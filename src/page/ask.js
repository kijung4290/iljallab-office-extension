/** 단추 몇 개로 묻는 창입니다. 누른 단추의 번호를 돌려줍니다. */
export function ask({ message, detail = '', buttons, defaultId = 0, cancelId = buttons.length - 1 }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    const row = document.createElement('div');
    row.className = 'ask-buttons';
    const finish = (index) => { dialog.close(); dialog.remove(); resolve(index); };
    buttons.forEach((label, index) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className: index === defaultId ? 'button primary' : 'button' });
      button.onclick = () => finish(index);
      row.append(button);
    });
    dialog.append(Object.assign(document.createElement('h2'), { textContent: message }));
    if (detail) dialog.append(Object.assign(document.createElement('p'), { textContent: detail }));
    dialog.append(row);
    dialog.oncancel = (event) => { event.preventDefault(); finish(cancelId); };
    document.body.append(dialog);
    dialog.showModal();
    row.children[defaultId]?.focus();
  });
}
