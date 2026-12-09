// 群組的 Group Properties 對話框（15-H2）：版面照 KiCad 10.0.8 的控制項樹（rec-pcb30 grpname-dlg，392×464）：
// Group name（開啟時取得焦點）、Library link、Locked、Group members 清單（「Footprint P2」等，與 Clarify Selection 相同的描述），
// 清單下方 +（對話框暫時關掉，在畫布上點選要加入的物件，點完再打開）與刪除（移出選取的成員），右下 Cancel、OK。
import { CheckCtrl, KiDialog, TextCtrl, formGrid, kdLabel, svgPath } from '@webos/kicad-ui';

export interface GroupDialogValues {
  name: string;
  libLink: string;
  locked: boolean;
  /** 對話框關閉時的成員（uuid）。 */
  members: string[];
}

export interface GroupMemberRow {
  uuid: string;
  label: string;
}

export interface GroupDialogCtx {
  /** 現在的成員：uuid 與清單上顯示的文字。 */
  members: GroupMemberRow[];
  /** 在畫布上點選物件（對話框已關掉），取消時 null。 */
  pickItem(): Promise<GroupMemberRow | null>;
}

export async function groupPropertiesDialog(prev: Omit<GroupDialogValues, 'members'>, ctx: GroupDialogCtx): Promise<GroupDialogValues | null> {
  let state = { ...prev, rows: [...ctx.members], current: -1 };
  for (;;) {
    let result: GroupDialogValues | null = null;
    let picking = false;
    const rows = [...state.rows];
    let current = state.current;
    const d: KiDialog = new KiDialog({
      title: 'Group Properties',
      className: 'pcb-group-props',
      onOk: () => {
        result = { name: name.el.value, libLink: lib.el.value, locked: locked.input.checked, members: rows.map((m) => m.uuid) };
      },
    });
    const name = new TextCtrl(d, state.name);
    const lib = new TextCtrl(d, state.libLink);
    const locked = new CheckCtrl(d, 'Locked', state.locked);
    const list = document.createElement('div');
    list.className = 'pcb-group-members';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Group members');
    list.tabIndex = 0;
    const render = (): void => {
      list.replaceChildren(
        ...rows.map((m, i) => {
          const r = document.createElement('div');
          r.className = 'pcb-group-member';
          r.setAttribute('role', 'option');
          r.setAttribute('aria-selected', String(i === current));
          r.textContent = m.label;
          r.addEventListener('click', () => {
            current = i;
            render();
          });
          return r;
        }),
      );
    };
    const btn = (title: string, path: string, fn: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kd-ibtn';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.append(svgPath(path));
      b.addEventListener('click', fn);
      return b;
    };
    const add = btn('Add member', 'M12 5v14M5 12h14', () => {
      picking = true;
      d.cancel();
    });
    const del = btn('Remove member', 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 10v6M14 10v6', () => {
      if (current < 0 || current >= rows.length) return;
      rows.splice(current, 1);
      current = Math.min(current, rows.length - 1);
      render();
    });
    render();
    const bar = document.createElement('div');
    bar.className = 'pcb-group-bar';
    bar.append(add, del);
    d.body.append(formGrid('auto 1fr', kdLabel('Group name:'), name.el, kdLabel('Library link:'), lib.el), locked.el, kdLabel('Group members:'), list, bar);
    const shown = d.show();
    name.el.focus();
    const ok = await shown;
    if (ok) return result;
    if (!picking) return null;
    state = { name: name.el.value, libLink: lib.el.value, locked: locked.input.checked, rows, current };
    const m = await ctx.pickItem();
    if (m && !rows.some((x) => x.uuid === m.uuid)) {
      state.rows = [...rows, m];
      state.current = state.rows.length - 1;
    }
  }
}
