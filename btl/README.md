# TriceHSK · Bài tập lớn hướng dịch vụ

Bản này chạy riêng trên máy thử với 5 dịch vụ NestJS, 5 database PostgreSQL, Redis, RabbitMQ và Nginx. Code trong `services/` dùng cùng thư viện hỗ trợ HTTP, PostgreSQL và hàng đợi. Mỗi service có entrypoint, Dockerfile, schema và container riêng. Nginx công bố cổng local 18080. MailDev dùng cổng local 18025 cho thư demo. Web học viên Next.js được lấy từ commit 59ffb79 của TriceHSK-Web và đặt trong thư mục `fe_user/`. Web đi qua cùng Gateway, ghi phiên đăng nhập bằng cookie riêng cho bản bài tập lớn và dùng SSE cho màn hình PK. Container Web phục vụ giao diện, bên cạnh 5 service nghiệp vụ.

## Khởi động

Từ thư mục chứa file này, dùng Node.js 24 và Docker Compose.

```powershell
node setup.mjs
docker compose up -d --build --wait
docker compose ps
```

Dùng `docker compose up` cho lần mở tiếp theo. Sau khi cấu hình xong, mở `http://127.0.0.1:18080/login` trên hai cửa sổ. Dùng tài khoản học viên `chau@demo.test` và `hung@demo.test`. Các tài khoản dùng `DEMO_PASSWORD` trong `.env` do lệnh setup tạo. Tệp `.env` và thư mục khóa được Git bỏ qua.

## Xác thực JWT tại Gateway

Nginx xác minh chữ ký RS256 bằng khóa công khai của Identity, đồng thời kiểm tra thời hạn, nơi phát hành và đối tượng nhận của token. Trên các API REST cần đăng nhập của Identity, Content, Learning và Game, Gateway trả `401` với mã `GATEWAY_UNAUTHENTICATED` nếu JWT thiếu hoặc không hợp lệ. Đăng nhập, đăng ký, đặt lại mật khẩu, tra cứu học liệu công khai và các tuyến health giữ nguyên khả năng truy cập trước khi đăng nhập. Mỗi service tiếp tục kiểm tra quyền đối với tài nguyên của mình. Game xác thực các kết nối Socket.IO ở handshake của namespace.

Để demo, gọi `GET /learning/v1/profiles/me` khi thiếu token để thấy `401`, sau đó đăng nhập và gọi cùng endpoint với `Authorization: Bearer <accessToken>` để thấy `200`. Có thể chạy `node acceptance.mjs` để kiểm tra các ca trên cùng ca tài khoản học viên bị từ chối quyền quản trị.

[Minh chứng HTTP của Gateway](evidence/gateway-jwt.json)

## Thử luồng chạy

- Đăng nhập hai tài khoản học viên. Tại sảnh Game PK, bấm Ghép trận và xác nhận sẵn sàng. Người đến lượt chọn đáp án. Sau 10 lượt (5 lượt mỗi người), hai cửa sổ hiển thị kết quả và trạng thái ghi thưởng. Game chốt tỷ số trong DB riêng rồi phát `MatchCompleted`. Learning ghi sổ qua RabbitMQ và trả `RewardApplied`.
- Mục Từ vựng dùng thẻ gốc của Web học viên và lưu trạng thái Đã nhớ hoặc Cần ôn vào Learning. Mục Hồ sơ hiển thị tài khoản, mục tiêu và số dư.
- Ở mục Luyện phát âm, chọn câu theo cấp HSK hoặc tự nhập tiếng Trung. Bản nhập mẫu lấy các bài công khai từ `GET /api/v1/practice-sets?skill=SPEAKING` và `GET /api/v1/practice-sets/{id}` của API TriceHSK gốc. Content giữ bản sao câu đọc, pinyin và nghĩa. Khi chấm một câu trong kho, hệ thống đối chiếu mã câu với văn bản gốc. Learning lưu tác vụ, AI chấm và trả kết quả qua RabbitMQ. Chạy `node import-speaking-prompts.mjs` rồi build lại Content để cập nhật bộ câu.
- Chấm thật dùng `ASSESSMENT_MODE=azure` cùng `AZURE_SPEECH_KEY` và `AZURE_SPEECH_REGION` trong `.env` của bản BTL. Khởi động lại AI bằng `docker compose up -d ai-assessment`. Tệp cấu hình được Git bỏ qua. Bản mới cài chưa có khóa dùng `ASSESSMENT_MODE=fixture` để thử quy trình và hiển thị kết quả mô phỏng.

## Kiểm thử

```powershell
node acceptance.mjs
node acceptance.mjs --faults
```

Lệnh thứ hai chạy trên Compose local và dừng/tạo lại riêng container Learning. Hai ca lỗi gồm tắt Learning trước khi ghi thưởng và làm chậm consumer 5 giây. Báo cáo JSON nằm trong `evidence/local/acceptance.json`. Phần test phát âm tự tạo WAV cho chế độ `fixture`. Khi chạy với Azure, đặt `BTL_ASSESSMENT_WAV` trỏ đến WAV PCM mono 16 kHz và `BTL_ASSESSMENT_REFERENCE` là câu tiếng Trung đã đọc trong tệp.

Phạm vi repo này là các luồng để nghiệm thu bài tập lớn. Backend, admin và tài liệu gốc nằm trong bản sao để đối chiếu. Tài liệu mẫu trong `../docs/huong-dich-vu/` lưu lịch sử thiết kế. Các API của bản chạy được ghi ở `openapi/`.

## Các màn hình mở rộng

| Màn hình | Demo |
| --- | --- |
| Chủ đề và từ vựng | Học liệu từ API công khai TriceHSK gốc, lưu trong Content. Mở `/learning`, chọn chủ đề để lọc từ, rồi lưu trạng thái ôn tập. |
| Đề thi và lịch sử | Vào `/exams`, xem đề, làm bài, tải lại trang để tiếp tục, nộp và xem từng đáp án. Mục `/history` giữ các lượt đã nộp. Hai đề mẫu miễn phí dùng câu trắc nghiệm HSK 1. Content giữ đề và đáp án. Learning lưu lượt làm, đếm thời hạn ở máy chủ và chấm từ bản câu hỏi đã chụp khi bắt đầu. |
| Hồ sơ và điểm danh | Mục `/profile` cho đổi mục tiêu HSK, điểm danh một lần mỗi ngày và xem số ngày đã điểm danh. |
| Xếp hạng và lịch sử phát âm | Mục `/leaderboard` xếp các trận PK hoàn thành trên bản BTL theo số trận thắng rồi tổng điểm. Mục `/practice/speaking/history` hiển thị tác vụ phát âm và kết quả, có nhãn khi dùng dữ liệu mô phỏng. |
| Quản lý học liệu | Đăng nhập bằng `admin@demo.test` với `DEMO_PASSWORD` để mở `/admin/content`. Thử thêm chủ đề, thêm hoặc sửa từ, thêm câu hỏi và xuất bản đề. |
| Quên mật khẩu | Mở `/forgot-password`, lấy thư trong MailDev ở `http://127.0.0.1:18025` rồi đặt lại qua liên kết dùng một lần. |

Để thử đăng nhập Google, đặt cùng `GOOGLE_CLIENT_ID` cho Web và Identity thông qua `.env` trong thư mục này và chạy lại Compose. Google Cloud cần cấu hình origin của máy demo. MailDev là hộp thư local. Nếu đổi cổng Gateway, đặt thêm `BTL_PUBLIC_URL` để liên kết đặt lại trỏ đúng cổng. Trang kỹ thuật ở `/btl-demo/`.

Chạy `node import-learning-catalog.mjs` rồi build lại Content để làm mới bản sao bài học và từ vựng từ API gốc. Khi nâng cấp bản BTL đã chạy kiểm thử PK, chạy `node hide-test-pk-ranks.mjs` một lần sau khi cập nhật container Game để loại các trận kiểm thử cũ khỏi thứ hạng. Các trận này vẫn còn trong lịch sử.

Ngân hàng trên `/admin/content` có tùy chọn **Dùng cho PK**. Realtime Game rút 10 câu cùng cấp HSK đã bật cờ này từ Content lúc ghép trận và lưu bản câu hỏi của trận. Bản dữ liệu local gồm 45 câu trắc nghiệm chữ từ các bài luyện công khai của TriceHSK gốc ở HSK 1–3. Chạy `node import-pk-questions.mjs` và build lại Content để cập nhật bộ nhập.

## Bộ minh chứng đã lưu

- [Kiểm thử màn hình mở rộng](evidence/expanded-ui.json) ghi 5 nhóm kiểm tra về đề thi, tiến độ, quyền quản trị và khôi phục mật khẩu.
- [Kết quả Postman chạy bằng Newman](evidence/newman.json) có 21 request và 22 assertion đạt.
- [Kết quả tích hợp và thử lỗi](evidence/acceptance.json) có 42 response được ghi lại, kèm xác nhận 503 khi Learning dừng và 504 khi Content bị tạm dừng lâu hơn thời hạn của Gateway.
- [Kiểm thử Web học viên bằng Chrome](evidence/student-ui.json) gồm đăng ký, đăng nhập, đăng xuất, ghi nhớ từ, PK qua SSE khi Learning bị tắt và bật lại, lịch sử, hồ sơ và ghi âm.
- [Kết quả hai client qua Socket.IO](evidence/socket.json) ghi hai client nhận cùng trận và revision từ Gateway.
- Kiểm tra logic tính điểm và hệ số thưởng bằng `npm test` tại thư mục `services`.

| Kịch bản local | Từ lúc chốt trận đến khi đọc được APPLIED | Từ lệnh bật lại Learning đến APPLIED | Giao dịch thưởng |
|---|---:|---:|---:|
| Chạy bình thường | 795 ms | — | 2 |
| Tắt Learning | 3541 ms | 2362 ms | 2 |
| Làm chậm Learning 5 giây | 6001 ms | — | 2 |

Mỗi trận có hai học viên đủ điều kiện, mỗi người nhận đúng một khoản. Thử phát một sự kiện mới cho cùng khóa nghiệp vụ đã ghi nhận sự kiện trong inbox và giữ nguyên số giao dịch. Mỗi dòng thời gian ở trên là một lượt đo của bản Compose local. Bộ kiểm thử bên dưới có cả kiểm thử API và kiểm thử trình duyệt. Luồng phát âm đang dùng chế độ fixture. Để lấy bằng chứng chất lượng chấm thật, cấu hình Azure Speech và dùng bản ghi giọng nói qua trang demo.
