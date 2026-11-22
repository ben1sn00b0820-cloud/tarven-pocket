import {sourceScope} from './source-sync.js';
import {createModifierPanel} from './super-modifier-ui.js';

/** Keep one live editor beside the narrative while SillyTavern replaces message DOM. */
export function createModifierHost({context, data, propose}) {
  let panel, scope, metadata;

  function dispose() {
    panel?.destroy();
    panel = null;
  }

  function place(chat, storyText) {
    const current = context();
    const nextScope = sourceScope(current);
    if (!chat || !nextScope || scope !== nextScope || metadata !== current?.chatMetadata) dispose();
    scope = nextScope;
    metadata = current?.chatMetadata;
    if (!chat || !scope) return;

    if (!panel) {
      const panelScope = scope;
      const scanNarrative = () => {
        const csb = globalThis.CSBCharacterState;
        if (!csb?.openScanner) throw Error('請啟用內建角色信息，再辨識正文角色。');
        csb.openScanner({scope: panelScope, mode: 'ai'});
      };
      panel = createModifierPanel({load: data.snapshot, apply: data.apply, validate: data.validate, propose, scanNarrative});
      panel.element.id = 'tp-super-modifier';
    }
    if (storyText) {
      if (panel.element.parentNode !== storyText.parentNode) storyText.after(panel.element);
    } else if (chat.lastElementChild !== panel.element) {
      chat.append(panel.element);
    }
  }

  return {
    place, dispose,
    refresh() { return panel?.refresh({passive: true}); },
    open(closePhone) {
      if (!panel) throw Error('請先開啟一個聊天，再使用超級修改系統。');
      closePhone();
      panel.open();
      panel.element.querySelector('summary, button')?.focus({preventScroll: true});
      panel.element.scrollIntoView({block: 'start'});
    },
  };
}
