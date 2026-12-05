// 取扱（商品×店舗）のチェックリストと保存。商品編集画面・店舗詳細画面の両方で使う。
import * as api from './backend.js';
import { esc } from './ui.js';

/**
 * チェックボックスの一覧。items: [{ id, label, sub? }]
 */
export function checklistHtml(name, items, checkedIds, emptyHtml) {
  if (!items.length) return emptyHtml;
  const checked = new Set(checkedIds);
  return `<div class="checklist">${items
    .map(
      (it) => `<label class="check-item">
        <input type="checkbox" name="${esc(name)}" value="${esc(it.id)}" ${checked.has(it.id) ? 'checked' : ''}>
        <span>${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>
      </label>`,
    )
    .join('')}</div>`;
}

export function checkedValues(form, name) {
  return [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);
}

/**
 * 取扱の変更を保存する。外す組み合わせに価格記録があれば確認ダイアログを出す。
 * @returns {Promise<null | { imageCleanupFailed: boolean }>} キャンセル時は null
 */
export async function confirmAndSaveLinks({ add, remove, removedNames }) {
  if (!add.length && !remove.length) return { imageCleanupFailed: false };
  if (remove.length) {
    const n = await api.countLinkedRecords(remove);
    if (n && !confirm(`取扱から外す「${removedNames.join('」「')}」の価格記録 ${n} 件（画像を含む）も削除されます。元に戻せません。よろしいですか？`)) {
      return null;
    }
  }
  return api.updateLinks({ add, remove });
}

/** 変更前後のID集合から追加・削除を求める */
export function diffIds(before, after) {
  const b = new Set(before);
  const a = new Set(after);
  return { added: after.filter((id) => !b.has(id)), removed: before.filter((id) => !a.has(id)) };
}
