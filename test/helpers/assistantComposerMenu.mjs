import { findElement, mountComponent } from './clientComponentHarness.mjs';

const rowsIn = (node, found = []) => {
  if (Array.isArray(node)) node.forEach((child) => rowsIn(child, found));
  else if (node && typeof node === 'object') {
    if (node.type?.name === 'MenuRow') found.push(node);
    rowsIn(node.props?.children, found);
  }
  return found;
};

/**
 * Yazma alanının tek etiketi ve menüsü. Etiket çizilmiyorsa `null` döner; menü
 * açılmıyorsa (etiket kapalıysa) `rows` boştur. Satırlar görünen adlarıyla okunur.
 */
export function composerMenu(output) {
  const options = findElement(output, (node) => node.type?.name === 'ComposerOptions');
  const view = options && mountComponent(options.type, options.props);
  if (!view?.output) return null;
  const isTrigger = (node) => node.props?.className === 'rota-composer-options';
  const trigger = findElement(view.output, isTrigger);
  if (!trigger.props.disabled) {
    trigger.ref.current = {};
    trigger.props.onClick();
    view.render();
  }
  const popover = findElement(view.output, (node) => node.props?.className === 'rota-composer-menu');
  const rows = rowsIn(view.output).map((row) => ({ label: row.props.label, group: row.props.role, button: mountComponent(row.type, row.props).output, help: row.props.help }));
  return { trigger: findElement(view.output, isTrigger), popover, rows, row: (label) => rows.find((row) => row.label === label) || null };
}
