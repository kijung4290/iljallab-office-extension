// 편집기 화면 안에서 누른 파일 단축키를 바깥 페이지로 넘깁니다. 넘기지 않으면 크롬의 페이지 저장 창이 뜹니다.
addEventListener('keydown', (event) => {
  let host = window;
  while (host !== host.parent && !host.officeBridge) host = host.parent;
  if (host.officeBridge?.key(event)) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);
