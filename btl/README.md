# TriceHSK · Bài tập lớn hướng dịch vụ

Bản này chạy riêng trên máy thử với 5 dịch vụ NestJS, 5 database PostgreSQL, Redis, RabbitMQ và Nginx. Code trong `services/` dùng cùng thư viện hỗ trợ HTTP, PostgreSQL và hàng đợi. Mỗi service có entrypoint, Dockerfile, schema và container riêng. Nginx chỉ công bố cổng local 18080. Web học viên Next.js được lấy từ commit 59ffb79 của TriceHSK-Web và đặt trong thư mục `fe_user/`. Web đi qua cùng Gateway, ghi phiên đăng nhập bằng cookie riêng cho bản bài tập lớn và dùng SSE cho màn hình PK. Container Web phục vụ giao diện, bên cạnh 5 service nghiệp vụ.

## Khởi động

Từ thư mục chứa file này, dùng Node.js 24 và Docker Compose.

```powershell
node setup.mjs
docker compose up -d --build --wait
docker compose ps
```

Dùng `docker compose up` cho lần mở tiếp theo. Sau khi cấu hình xong, mở `http://127.0.0.1:18080/login` trên hai cửa sổ. Dùng tài khoản học viên `chau@demo.test` và `hung@demo.test`. Các tài khoản dùng `DEMO_PASSWORD` trong `.env` do lệnh setup tạo. Tệp `.env` và thư mục khóa được Git bỏ qua.

## Thử luồng chạy

- Đăng nhập hai tài khoản học viên. Tại sảnh Game PK, bấm Ghép trận và xác nhận sẵn sàng. Người đến lượt chọn đáp án. Sau 5 lượt, hai cửa sổ hiển thị kết quả và trạng thái ghi thưởng. Game chốt tỷ số trong DB riêng rồi phát `MatchCompleted`. Learning ghi sổ qua RabbitMQ và trả `RewardApplied`.
- Mục Từ vựng dùng thẻ gốc của Web học viên và lưu trạng thái Đã nhớ hoặc Cần ôn vào Learning. Mục Hồ sơ hiển thị tài khoản, mục tiêu và số dư.
- Ở mục Luyện phát âm, nhập câu mẫu rồi dùng nút ghi âm của Web học viên. Giao diện chuyển bản ghi thành WAV trước khi nộp. Learning trả mã yêu cầu, AI xử lý bất đồng bộ, Learning trả kết quả sau khi worker hoàn thành. Cấu hình demo mặc định là `fixture`. Kết quả sẽ ghi `provider: fixture`. Để chấm thật, đặt `ASSESSMENT_MODE=azure`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` rồi tạo lại container AI. Dùng WAV PCM mono 16 kHz hợp lệ và câu mẫu khớp nội dung nói.

## Kiểm thử

```powershell
node acceptance.mjs
node acceptance.mjs --faults
```

Lệnh thứ hai chạy trên Compose local và dừng/tạo lại riêng container Learning. Hai ca lỗi gồm tắt Learning trước khi ghi thưởng và làm chậm consumer 5 giây. Báo cáo JSON nằm trong `evidence/local/acceptance.json`. Phần test phát âm dùng WAV sinh sẵn cho chế độ fixture. Ca xác nhận Azure cần một bản ghi giọng nói thật và cấu hình thật trên máy demo.

Phạm vi repo này là các luồng để nghiệm thu bài tập lớn. Backend, admin và tài liệu gốc nằm trong bản sao để đối chiếu. Tài liệu mẫu trong `../docs/huong-dich-vu/` lưu lịch sử thiết kế. Các API của bản chạy được ghi ở `openapi/`.

Các luồng UI đã nối gồm đăng nhập/đăng ký, PK và lịch sử PK, từ vựng, hồ sơ đọc và ghi âm phát âm. Các chức năng khác cần hoàn thiện API tương ứng. Trang kỹ thuật ở đường dẫn `/btl-demo/`.

## Bộ minh chứng đã lưu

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
