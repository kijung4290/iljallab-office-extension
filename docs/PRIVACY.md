# 일잘랩오피스 바로 열기 개인정보 처리 안내 / Privacy Policy

적용 버전 0.5.0 · 2026년 12월 29일 (Effective v0.5.0 · Dec 29, 2026)

일잘랩오피스 바로 열기는 메일과 웹페이지의 문서(PDF·HWP·HWPX·XLSX)와 ZIP 파일을 크롬에서 열고 수정해 답장하며, 압축 파일을 로컬 폴더에 바로 풀어 주는 확장프로그램입니다. 개발자가 운영하는 서버와 외부 분석 도구가 없으며, 사용자의 정보를 개발자나 제3자에게 전송하지 않습니다. 편집기와 글꼴, 압축 풀기 프로그램은 모두 확장 안에 들어 있습니다.

## 사용 중에 읽는 정보

| 정보 | 쓰는 곳 |
|---|---|
| 사용자가 여는 문서와 ZIP 파일의 이름과 내용 | 편집기에 표시하고 고치거나 로컬 폴더에 압축을 풀기 |
| 다운로드하는 파일의 이름, 주소, 저장 위치, 이전 페이지 주소, 크롬의 위험 판정 | 열 수 있는 형식인지, ZIP인지, 사용자가 정한 제외·믿는 사이트인지 확인하기 |
| 다음·한메일, 네이버 메일, Gmail, Outlook 웹의 메일 화면(첨부 이름과 주소, 메일 번호, 답장 표시, 로그인한 메일 주소) | 첨부 옆에 열기·압축 풀기 단추를 붙이고 답변 상태를 표시하기 |
| 확장 아이콘을 눌렀을 때 현재 탭의 주소 | 지금 보는 문서 열기, 현재 사이트를 ZIP 규칙에 추가하기 |
| 사용자가 입력한 ZIP 암호 | 압축을 푸는 동안에만 쓰고 저장하지 않음 |

첨부는 사용자가 열거나 내려받을 때 원래 메일 서비스나 웹사이트에서 받아 옵니다. 이때 해당 사이트의 기존 로그인 상태를 사용하며, 다른 곳으로 보내지 않습니다.

## 이 PC에 남는 자료

| 내용 | 저장 방식 | 삭제 방법 |
|---|---|---|
| 사용 설정, 언어 설정(한글/영어), 기관명, 파일 이름 규칙, ZIP 제외·믿는 사이트 | 크롬 로컬 저장소 | 저장·설정의 설정 초기화 |
| 메일별 답변 상태와 시각, 첨부의 열람·저장 상태와 문서 종류 | 메일 주소와 원문 번호를 해시로 바꾼 값으로 구분해 저장. 메일 제목과 본문은 저장하지 않음 | 저장·설정의 내 기록 삭제 |
| 공용메일 공유 폴더 핸들 및 연결 주소 목록 | 확장 전용 IndexedDB(로컬 저장소에는 해시만 저장) | 공유 폴더 설정의 연결 해제 |
| 최근 ZIP 처리 기록 10개, 확인을 기다리는 ZIP 최대 50개 | 파일 이름, 파일 수, 결과와 시각. 기다리는 파일은 위치와 실행 파일 이름도 저장 | 기록 지우기, 풀지 않기, 내 기록 삭제 |
| 편집 중인 문서의 임시 사본 및 첨부 대기 문서 | 확장 전용 저장소(첨부 대기 최대 15분) | 탭을 닫거나 크롬을 다시 시작하면 지움 |

확장프로그램을 삭제하면 확장 안의 자료가 모두 지워집니다. 사용자가 저장한 문서와 이미 푼 파일은 그대로 남습니다.

## 사용자가 직접 보내거나 공유하는 경우

- **메일에 첨부 / 원래 메일에 답장**을 누르면 고른 문서를 사용자가 연 메일 작성창에 넣습니다. 보내기는 사용자가 직접 누릅니다.
- 공유 폴더 기능은 기본으로 꺼져 있습니다. 사용자가 폴더를 직접 고르고 공용메일 주소를 등록하면 그 폴더 안의 `Iljallab-Replies`에 해시로 만든 파일 이름과 처리 방식, 시각만 기록합니다. 메일 제목, 본문, 첨부파일, 직원 이름은 기록하지 않습니다.
- 푼 파일과 내려받은 파일은 크롬의 다운로드 기능으로 로컬 폴더에 저장합니다.

## Chrome 웹 스토어 정책

Google API와 크롬 확장 권한으로 얻은 정보의 사용은 [Chrome 웹 스토어 사용자 데이터 정책](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)과 제한적 사용 요건을 따릅니다. 정보를 판매하거나 광고, 신용 판단에 쓰지 않습니다.

---

## English Summary (Privacy Policy)

**Iljallab Office — Mail Docs & Auto Unzip** processes all documents (PDF, HWP, HWPX, XLSX) and ZIP archives **100% locally inside your browser**. There is no developer backend server, no analytics, and no third-party data transmission.

- **Mail & attachments**: Read only when you view supported webmail (Gmail, Outlook Web, Daum/Hanmail, Naver Mail) or click to open/unzip an attachment. Files stay on your device.
- **ZIP extraction**: Extracted directly into your local Downloads folder. Passwords entered for encrypted archives are used in memory only and never saved.
- **Shared mailbox reply sync (optional)**: Off by default. If you link a local/network shared folder and one or more shared mailbox addresses, only SHA-256 hashed filenames, status kind, and timestamps are stored inside `Iljallab-Replies` — never email subjects, bodies, attachments, or personal names.
- **Local storage**: Preferences (including Korean/English language setting), filename rules, and local history stay in your Chrome profile and can be cleared anytime from Settings.
- **Compliance**: Use of information received from Chrome extension APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## 문의 / Contact

- GitHub: https://github.com/kijung4290/iljallab-office-extension
- Email: `parkjuim90@naver.com`
- 이슈 제보 시 실제 개인정보와 업무 문서, 메일 원문이 보이는 화면은 올리지 마세요. (Please do not include real personal data or confidential documents in issue reports.)
