import {styleParams} from './draw.js';

// A portable pack contains prompt text and drawing parameters. Covers and local IDs belong to the source library.
export function stylePack(name, styles, grouped = false) {
  if (typeof name !== 'string' || !name.trim() || !Array.isArray(styles) || !styles.length) throw Error('畫風包沒有名稱或畫風');
  const rows = styles.map(style => {
    if (!style || typeof style.name !== 'string' || !style.name.trim()) throw Error('畫風缺少名稱');
    const row = {name: style.name.trim().slice(0, 60)};
    for (const key of ['artist', 'positive', 'negative']) {
      if (typeof style[key] !== 'string' || style[key].length > 4000) throw Error('畫風提示詞格式無效');
      row[key] = style[key];
    }
    if (style.params != null) {
      if (typeof style.params !== 'object' || Array.isArray(style.params)) throw Error('參數格式無效');
      row.params = styleParams(style.params);
    }
    return row;
  });
  return {format: 'st-iphonie.styles', version: 1, name: name.trim().slice(0, 60), grouped, styles: rows};
}

export function readStylePack(data) {
  if (data?.format !== 'st-iphonie.styles' || data.version !== 1) throw Error('請選擇 ST-iPhonie 匯出的畫風包');
  return stylePack(data.name, data.styles, data.grouped === true || data.styles?.length > 1);
}
