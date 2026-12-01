import { findTargetContinuityGaps } from './target-selection.js';

export function stageAutomationStatus(state, materials, { batch = materials.targets, records = [], busy = false } = {}) {
    const auto = state.automation || {};
    const status = (code, title, detail = '', action = null) => ({ code, title, detail, action });
    if (!auto.enabled) return status('off', '自動總結已關閉');
    const hashes = new Set(batch.map(block => block.hash));
    const sameBatch = item => item.kind === 'stage' && hashes.size > 0 && item.sourceHashes?.length === hashes.size
        && item.sourceHashes.every(hash => hashes.has(hash));
    const task = (state.taskQueue || []).find(item => sameBatch(item) && ['queued', 'running', 'failed'].includes(item.status));
    const draft = (state.drafts || []).find(sameBatch);
    if (task?.status === 'running' && busy) return status('running', '正在生成階段總結');
    if (draft && !draft.metadata?.inputError) return status('draft', '已生成，等待儲存', '', { tab: 'drafts', label: '檢視草稿' });
    if (task?.status === 'failed') return status('failed', '階段總結失敗', task.error || '請檢視任務詳情',
        state.taskQueuePaused ? { tab: 'drafts', label: '檢視失敗任務' } : { taskId: task.id, label: '重試總結' });
    if (state.taskQueuePaused) return status('paused', '總結佇列已暫停', '', { tab: 'drafts', label: '檢視佇列' });
    if (task) return status('queued', '階段總結已排隊', '', { tab: 'drafts', label: '檢視佇列' });
    const ids = batch.flatMap(block => [block.messageId, ...(block.sourceMessageIds || [])]).filter(Number.isFinite);
    const selectedFloors = new Set(ids);
    const relevantIssues = materials.issues?.filter(issue => !ids.length || !issue.floors.length
        || issue.floors.some(id => id >= Math.min(...ids) && id <= Math.max(...ids) && !selectedFloors.has(id)));
    const invalid = relevantIssues ? relevantIssues.map(issue => issue.reason) : materials.invalid || [];
    if (invalid.length) return status('invalid', '本批摘要材料需要檢查', invalid.slice(0, 3).join('；'),
        relevantIssues?.[0] ? { summaryKey: relevantIssues[0].key, summaryType: relevantIssues[0].type, label: '檢視異常摘要' }
            : { tab: 'preview', label: '檢視摘要' });
    const gaps = findTargetContinuityGaps(batch, records, { includeLeading: false });
    if (gaps.length) return status('gap', '缺少摘要，自動總結暫停', gaps.slice(0, 8).map(item => '第 ' + item.id + ' 樓').join('、'),
        { tab: 'scan', label: '檢查缺失摘要' });
    const measure = list => auto.triggerType === 'chars' ? list.reduce((n, b) => n + String(b.content || '').length, 0) : list.length;
    const count = measure(materials.targets);
    const threshold = auto.triggerType === 'chars' ? auto.charInterval || 12000 : auto.floorInterval || 10;
    if (count < threshold) return status('waiting', '還差 ' + (threshold - count).toLocaleString() + (auto.triggerType === 'chars' ? ' 字' : ' 條摘要'));
    // Automatic runs leave out the last reply while it can still be rerolled (see summary-selectors).
    const open = materials.openFloor;
    const touchesOpen = block => (block.sourceMessageIds?.length ? block.sourceMessageIds : [block.messageId]).includes(open);
    if (Number.isInteger(open) && open >= 0 && measure(materials.targets.filter(block => !touchesOpen(block))) < threshold) {
        return status('holding', '等下一條回覆後整理', '第 ' + open + ' 樓是最新回覆，可能還會重 roll；發出下一條訊息後再總結');
    }
    if (busy) return status('busy', '等待當前處理完成');
    if (auto.mode === 'remind') return status('remind', '已達到提醒條件', '', { tab: 'preview', label: '前往總結' });
    return status('ready', '已就緒，等待執行', materials.issues?.length ? `另有 ${materials.issues.length} 條異常摘要，未用於本批` : '');
}
