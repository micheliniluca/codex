// Piccole utilità DOM senza framework.

type Attrs = Record<string, unknown> & { class?: string; style?: string };
type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in el && k !== 'list' && k !== 'style') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.firstChild.remove();
}

export interface ModalButton<T> { label: string; value: T; primary?: boolean; danger?: boolean }

/**
 * Finestra modale. `onBeforeClose` può impedire la chiusura (es. validazione) restituendo false.
 * Esc / chiusura equivalgono al valore `cancelValue`.
 */
export function modal<T>(opts: {
  title: string;
  body: Node;
  buttons: ModalButton<T>[];
  cancelValue: T;
  wide?: boolean;
  onBeforeClose?: (v: T) => boolean | Promise<boolean>;
}): Promise<T> {
  return new Promise(resolve => {
    const dlg = h('dialog', { class: 'modal' + (opts.wide ? ' wide' : '') });
    const close = async (v: T) => {
      if (v !== opts.cancelValue && opts.onBeforeClose && !(await opts.onBeforeClose(v))) return;
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.append(
      h('header', {}, h('h2', {}, opts.title), h('button', { class: 'icon', title: 'Chiudi', onclick: () => close(opts.cancelValue) }, '✕')),
      h('div', { class: 'modal-body' }, opts.body),
      h('footer', {}, ...opts.buttons.map(b => h('button', { class: b.primary ? 'primary' : b.danger ? 'danger' : 'secondary', onclick: () => close(b.value) }, b.label))),
    );
    dlg.addEventListener('cancel', e => { e.preventDefault(); close(opts.cancelValue); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export async function alertBox(title: string, text: string | Node): Promise<void> {
  await modal({ title, body: typeof text === 'string' ? h('p', {}, text) : text, buttons: [{ label: 'OK', value: true, primary: true }], cancelValue: true });
}

export async function prompt(title: string, label: string, value = ''): Promise<string | null> {
  const input = h('input', { type: 'text', value });
  const body = h('label', { class: 'field' }, h('span', {}, label), input);
  setTimeout(() => input.select(), 0);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') (input.closest('dialog')?.querySelector('footer .primary') as HTMLButtonElement)?.click(); });
  const ok = await modal({ title, body, buttons: [{ label: 'Annulla', value: false }, { label: 'OK', value: true, primary: true }], cancelValue: false });
  return ok ? input.value.trim() : null;
}

let toastTimer: number | undefined;
export function toast(text: string, kind: 'ok' | 'err' | 'info' = 'info', ms?: number): void {
  let el = document.getElementById('toast');
  if (!el) { el = h('div', { id: 'toast' }); document.body.append(el); }
  el.className = 'show ' + kind;
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), ms ?? (kind === 'err' ? 6000 : 3000));
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "2026-11-20" → "20/11/2026". */
export function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Come el.append, ma accetta anche null/false/array (comodo per parti condizionali). */
export function add(el: HTMLElement, ...children: (Child | Child[])[]): void {
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
}
