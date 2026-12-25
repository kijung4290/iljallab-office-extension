// 편집기 화면 안에서 누른 파일 단축키를 바깥 페이지로 넘깁니다. 넘기지 않으면 크롬의 페이지 저장 창이 뜹니다.
const officeHost = () => {
  let host = window;
  while (host !== host.parent && !host.officeBridge) host = host.parent;
  return host.officeBridge;
};
// 한 화면에 두 문서를 볼 때 어느 쪽을 쓰는지 알립니다.
addEventListener('pointerdown', () => officeHost()?.focused(), true);
addEventListener('keydown', (event) => {
  if (officeHost()?.key(event)) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);
