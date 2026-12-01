export function inspectSummaryMaterials(blocks = []) {
    const invalid = [];
    let textLength = 0;
    for (const [index, block] of blocks.entries()) {
        const raw = String(block?.content || '');
        let text = raw.replace(/<(script|style|thinking|think|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
        if (/<details\b/i.test(text)) text = text.replace(/<summary\b[^>]*>[\s\S]*?<\/summary>/gi, '');
        text = text.replace(/<[^>]*>/g, '').replace(/&(?:nbsp|#160|#xA0);/gi, ' ').trim();
        const meaningful = text.replace(/[\s\p{P}\p{S}]/gu, '');
        if (!meaningful || /^(?:劇情摘要|摘要|階段總結|總結|劇集終了點選回看|輸出推理過程|推理過程|思考過程|thinking|analysis|reasoning)$/i.test(meaningful)) {
            const floor = Number.isFinite(block?.messageId) && block.messageId < Number.MAX_SAFE_INTEGER ? '第 ' + block.messageId + ' 樓' : '第 ' + (index + 1) + ' 條材料';
            invalid.push(floor + (block.matchedTag ? ' <' + block.matchedTag + '>' : ''));
        } else textLength += text.length;
    }
    return { count: blocks.length, textLength, invalid };
}
