const typeNames = {
  text: '文字', longtext: '長文字', number: '數值', boolean: '是／否', bar: '進度條',
  select: '單選', multiselect: '多選', list: '清單',
};
const templates = { auto: '自動', common: '通用', female: '女性', male: '男性' };

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(text, className, action) {
  const control = node('button', className, text);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function labelled(text, control) {
  const label = node('label', 'tpsm-label');
  control.setAttribute('aria-label', text);
  label.append(node('span', '', text), control);
  return label;
}

function option(control, value, text) {
  const item = node('option', '', text);
  item.value = value;
  control.append(item);
}

function display(value, field) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return '未設定';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) return value.join('、');
  if (field?.id === '@template') return templates[value] ?? String(value);
  return String(value) + (field?.unit ? ' ' + field.unit : '');
}

function valueEditor(field) {
  const { type, value } = field;
  let control;
  let read;
  if (type === 'boolean' || type === 'select' || type === 'multiselect') {
    control = node('select');
    if (type === 'multiselect') {
      control.multiple = true;
      control.size = Math.min(5, Math.max(2, field.options?.length || 0));
    } else if (value == null || !field.id?.startsWith('@')) {
      option(control, '', '未設定');
    }
    if (type === 'boolean') {
      option(control, 'true', '是');
      option(control, 'false', '否');
      read = () => control.value === '' ? null : control.value === 'true';
    } else {
      for (const choice of field.options || []) option(control, choice, display(choice, { id: field.id }));
      read = () => control.multiple ? Array.from(control.selectedOptions, item => item.value) : control.value || null;
    }
    if (control.multiple) {
      for (const item of control.options) item.selected = Array.isArray(value) && value.includes(item.value);
    } else {
      control.value = value == null ? '' : String(value);
    }
  } else if (type === 'number' || type === 'bar') {
    control = node('input');
    control.type = 'number';
    control.step = 'any';
    control.inputMode = 'decimal';
    if (Number.isFinite(field.min)) control.min = field.min;
    if (Number.isFinite(field.max)) control.max = field.max;
    control.value = value ?? '';
    read = () => control.value === '' ? null : control.valueAsNumber;
  } else {
    control = node(type === 'longtext' || type === 'list' ? 'textarea' : 'input');
    if (type === 'list') control.placeholder = '每行一個項目';
    control.value = Array.isArray(value) ? value.join('\n') : value ?? '';
    read = () => type === 'list' ? control.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean) : control.value;
  }
  return { control, read };
}

// The card is a view over the current snapshot. In particular, AI suggestions never write here on arrival.
export function createModifierPanel({ load, apply, propose, validate, scanNarrative }) {
  const element = node('section', 'tpsm');
  element.dataset.tpSuperModifier = '';
  const title = node('strong', 'tpsm-title', '超級修改系統');
  const subtitle = node('span', 'tpsm-subtitle', '角色屬性編輯');
  const heading = node('span', 'tpsm-heading');
  heading.append(title, subtitle);
  const mark = node('span', 'tpsm-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(node('i'), node('i'), node('i'));
  const chevron = node('span', 'tpsm-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  const toggle = button('', 'tpsm-toggle', () => expanded ? close() : open());
  toggle.setAttribute('aria-label', '超級修改系統');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.append(mark, heading, chevron);

  const body = node('div', 'tpsm-body');
  body.hidden = true;
  const toolbar = node('div', 'tpsm-toolbar');
  const roleSelect = node('select');
  const rescan = button('重新偵測', 'tpsm-btn', () => refresh());
  toolbar.append(labelled('角色', roleSelect), rescan);
  const roleMeta = node('div', 'tpsm-meta');
  const scan = scanNarrative && button('從正文辨識角色', 'tpsm-scan', async () => {
    try { await scanNarrative(); }
    catch (error) { if (!destroyed) message(error.message || '無法開啟正文掃描。', true); }
  });
  const tabs = node('div', 'tpsm-tabs');
  const profileTab = button('角色屬性', '', () => switchTab('profile'));
  const aiTab = button('AI 修改', '', () => switchTab('ai'));
  tabs.append(profileTab, aiTab);
  const view = node('div', 'tpsm-view');
  const status = node('div', 'tpsm-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const controls = node('fieldset', 'tpsm-controls');
  controls.append(toolbar, roleMeta, tabs, view);
  body.append(controls, status);
  element.append(toggle, body);

  let snapshot = null;
  let selected = '';
  let tab = 'profile';
  let expanded = false;
  let editing = false;
  let destroyed = false;
  let generation = 0;
  let busy = false;
  let search = '';
  let instruction = '';
  let proposal = null;
  let groupsOpen = null;

  const character = () => snapshot?.characters.find(row => row.id === selected);
  function message(text = '', error = false) {
    status.textContent = text;
    status.classList.toggle('tpsm-error', error);
  }
  function pending(value) {
    busy = value;
    controls.disabled = value;
    if (value) body.setAttribute('aria-busy', 'true');
    else body.removeAttribute('aria-busy');
  }
  function resetDrafts() {
    search = '';
    instruction = '';
    proposal = null;
    groupsOpen = null;
  }
  function switchTab(next) {
    if (busy || next === tab) return;
    tab = next;
    message();
    render();
  }
  roleSelect.addEventListener('change', () => {
    selected = roleSelect.value;
    resetDrafts();
    message();
    render();
  });

  function render() {
    editing = false;
    roleSelect.replaceChildren();
    const roster = snapshot?.characters ?? [];
    const names = new Map(), sources = new Map();
    for (const row of roster) {
      names.set(row.name, (names.get(row.name) || 0) + 1);
      const key = JSON.stringify([row.name, row.source]);
      sources.set(key, (sources.get(key) || 0) + 1);
    }
    for (const row of roster) {
      let label = row.name;
      if (names.get(row.name) > 1) {
        label += ' · ' + (row.source || '角色信息');
        if (sources.get(JSON.stringify([row.name, row.source])) > 1) label += ' · ' + row.id;
      }
      option(roleSelect, row.id, label);
    }
    if (!character()) selected = snapshot?.characters[0]?.id || '';
    roleSelect.value = selected;
    const role = character();
    toolbar.firstElementChild.hidden = !role;
    roleMeta.hidden = !role && !scan;
    tabs.hidden = !role;
    roleMeta.replaceChildren();
    profileTab.setAttribute('aria-pressed', String(tab === 'profile'));
    aiTab.setAttribute('aria-pressed', String(tab === 'ai'));
    subtitle.textContent = snapshot ? '已偵測 ' + snapshot.characters.length + ' 位角色' : '角色屬性編輯';
    view.replaceChildren();
    if (!role) {
      if (scan) roleMeta.append(scan);
      view.append(node('div', 'tpsm-empty', snapshot ? '這段對話還沒有偵測到角色。' : '尚未取得角色資料。'));
      return;
    }
    const presence = node('span', 'tpsm-presence', role.present == null ? '出場狀態未定' : role.present ? '在場' : '離場');
    presence.dataset.present = String(role.present);
    roleMeta.append(presence, node('span', '', role.fields.length + ' 項屬性'));
    if (role.source) roleMeta.append(node('span', 'tpsm-source', role.source));
    if (scan) roleMeta.append(scan);
    if (tab === 'ai') renderAI(role);
    else renderFields(role);
  }

  function renderFields(role) {
    const tools = node('div', 'tpsm-field-tools');
    const filter = node('input');
    filter.type = 'search';
    filter.setAttribute('aria-label', '搜尋屬性');
    filter.placeholder = '搜尋屬性';
    filter.value = search;
    const add = button('新增條目', 'tpsm-btn tpsm-accent', () => showEditor(role));
    add.setAttribute('aria-label', '新增條目');
    tools.append(filter, add);
    const list = node('div', 'tpsm-list');
    view.append(tools, list);
    function updateList() {
      const query = search.trim().toLocaleLowerCase();
      const groups = new Map();
      for (const field of role.fields) {
        const group = field.group || '角色資料';
        if (query && ![field.label, group, field.id].some(text => String(text).toLocaleLowerCase().includes(query))) continue;
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(field);
      }
      const fragment = document.createDocumentFragment();
      if (!groups.size) fragment.append(node('div', 'tpsm-empty', query ? '沒有符合的屬性。' : '尚無屬性，可以新增第一個條目。'));
      if (!groupsOpen && !query) groupsOpen = new Set([...groups.keys()].slice(0, 1));
      for (const [group, fields] of groups) {
        const details = node('details', 'tpsm-group');
        details.open = Boolean(query) || Boolean(groupsOpen?.has(group));
        const summary = node('summary');
        summary.append(node('span', '', group), node('span', 'tpsm-count', String(fields.length)));
        details.append(summary);
        details.addEventListener('toggle', () => {
          if (query || !groupsOpen || !details.isConnected) return;
          if (details.open) groupsOpen.add(group);
          else groupsOpen.delete(group);
        });
        for (const field of fields) {
          const row = button('', 'tpsm-field', () => showEditor(role, field));
          row.setAttribute('aria-label', '編輯' + field.label);
          const fieldName = node('span', 'tpsm-field-name', field.label);
          const value = node('span', 'tpsm-field-value', display(field.value, field));
          const editIcon = node('span', 'tpsm-edit-icon', '›');
          editIcon.setAttribute('aria-hidden', 'true');
          row.append(fieldName, value, editIcon);
          details.append(row);
        }
        fragment.append(details);
      }
      list.replaceChildren(fragment);
    }
    updateList();
    filter.addEventListener('input', () => { search = filter.value; updateList(); });
  }

  function showEditor(role, field) {
    editing = true;
    message();
    view.replaceChildren();
    const back = button('返回屬性', 'tpsm-back', () => { message(); render(); });
    back.setAttribute('aria-label', '返回屬性');
    const form = node('form', 'tpsm-form');
    const title = node('strong', 'tpsm-form-title', field ? field.label : '新增條目');
    form.append(title);
    let name;
    let type;
    if (!field) {
      name = node('input');
      name.required = true;
      name.maxLength = 80;
      name.placeholder = '例如：洞察力';
      type = node('select');
      for (const id of ['text', 'longtext', 'number', 'boolean']) option(type, id, typeNames[id]);
      const columns = node('div', 'tpsm-columns');
      columns.append(labelled('條目名稱', name), labelled('資料類型', type));
      form.append(columns);
    }
    const valueArea = node('div');
    let editor;
    function drawValue() {
      const model = field ?? { type: type.value, value: null };
      editor = valueEditor(model);
      const hints = [model.description];
      if (['number', 'bar'].includes(model.type) && Number.isFinite(model.min) && Number.isFinite(model.max) &&
          model.min > -Number.MAX_VALUE && model.max < Number.MAX_VALUE) {
        hints.push('範圍 ' + model.min + ' 至 ' + model.max + (model.unit ? ' ' + model.unit : ''));
      } else if (model.unit) hints.push('單位 ' + model.unit);
      valueArea.replaceChildren(labelled('屬性值', editor.control));
      if (hints.some(Boolean)) valueArea.append(node('div', 'tpsm-hint', hints.filter(Boolean).join('　')));
    }
    drawValue();
    type?.addEventListener('change', drawValue);
    const save = node('button', 'tpsm-btn tpsm-primary', field ? '儲存修改' : '新增並儲存');
    save.type = 'submit';
    form.append(valueArea, save);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (busy) return;
      const operation = { characterId: role.id, value: editor.read() };
      if (field) operation.fieldId = field.id;
      else Object.assign(operation, { label: name.value.trim(), type: type.value });
      void saveChanges([operation]);
    });
    view.append(back, form);
    (field ? editor.control : name).focus({ preventScroll: true });
  }

  function renderAI(role) {
    const form = node('form', 'tpsm-form');
    const prompt = node('textarea');
    prompt.required = true;
    prompt.value = instruction;
    prompt.placeholder = '例如：把信任值調到 80，並新增「擅長技能」為劍術。';
    prompt.addEventListener('input', () => {
      instruction = prompt.value;
      if (proposal) {
        proposal = null;
        preview.replaceChildren();
        message();
      }
    });
    const ask = node('button', 'tpsm-btn tpsm-primary', '產生預覽');
    ask.type = 'submit';
    form.append(labelled('修改指令', prompt), ask);
    const preview = node('div', 'tpsm-preview');
    function showPreview() {
      preview.replaceChildren();
      if (!proposal?.length) return;
      const list = node('dl', 'tpsm-diffs');
      for (const op of proposal) {
        const field = role.fields.find(item => item.id === op.fieldId);
        const item = node('div');
        const name = node('dt', '', field ? field.label : op.label);
        const diff = node('dd');
        const before = node('span', 'tpsm-before', field ? display(field.value, field) : '新增條目');
        const arrow = node('span', 'tpsm-arrow', '→');
        arrow.setAttribute('aria-label', '改為');
        const after = node('span', 'tpsm-after', display(op.value, field));
        diff.append(before, arrow, after);
        item.append(name, diff);
        list.append(item);
      }
      const actions = node('div', 'tpsm-actions');
      actions.append(button('捨棄預覽', 'tpsm-btn', () => { proposal = null; showPreview(); message(); }),
        button('套用修改', 'tpsm-btn tpsm-primary', () => saveChanges(proposal)));
      preview.append(node('strong', 'tpsm-form-title', '修改預覽 · ' + proposal.length + ' 項'), list, actions);
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || !instruction.trim()) return;
      proposal = null;
      showPreview();
      const ticket = ++generation;
      pending(true);
      message('正在產生修改預覽…');
      try {
        const operations = await propose(role, instruction.trim());
        if (destroyed || ticket !== generation) return;
        const checked = validate && operations.length ? validate(snapshot, operations) : operations;
        proposal = checked;
        message(proposal.length ? '' : 'AI 沒有提出修改。');
        showPreview();
      } catch (error) {
        if (!destroyed && ticket === generation) message(error.message || '無法產生修改預覽。', true);
      } finally {
        if (!destroyed && ticket === generation) pending(false);
      }
    });
    view.append(form, preview);
    showPreview();
  }

  async function saveChanges(operations) {
    if (busy || !operations?.length) return;
    const ticket = ++generation;
    pending(true);
    message('正在儲存…');
    try {
      const result = await apply(snapshot, operations);
      if (destroyed || ticket !== generation) return;
      snapshot = result;
      proposal = null;
      render();
      message('已儲存 ' + operations.length + ' 項修改。');
    } catch (error) {
      if (!destroyed && ticket === generation) message(error.message || '儲存失敗，請重新偵測角色。', true);
    } finally {
      if (!destroyed && ticket === generation) pending(false);
    }
  }

  async function refresh({ passive = false } = {}) {
    if (destroyed) return;
    if (passive && (!expanded || busy || editing || (tab === 'ai' && instruction) || proposal ||
      view.contains(document.activeElement))) return;
    const ticket = ++generation;
    proposal = null;
    if (!expanded) {
      snapshot = null;
      resetDrafts();
      pending(false);
      return;
    }
    if (!passive) { pending(true); message('正在偵測角色…'); }
    try {
      const result = await load();
      if (destroyed || ticket !== generation) return;
      if (passive && snapshot?.scope === result.scope && snapshot?.revision === result.revision) return;
      if (snapshot?.scope !== result.scope) { selected = ''; resetDrafts(); }
      snapshot = result;
      render();
      message();
    } catch (error) {
      if (destroyed || ticket !== generation) return;
      snapshot = null;
      resetDrafts();
      render();
      message(error.message || '無法讀取角色資料。', true);
    } finally {
      if (!destroyed && ticket === generation) pending(false);
    }
  }
  function open() {
    if (expanded || destroyed) return;
    expanded = true;
    body.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    if (!busy) return refresh({ passive: Boolean(snapshot) });
  }
  function close() {
    expanded = false;
    body.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  }
  function destroy() {
    destroyed = true;
    ++generation;
    element.remove();
  }
  return { element, open, refresh, destroy };
}
