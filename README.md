# TriceHSK BTL

Bản bài tập lớn môn Phát triển phần mềm hướng dịch vụ của nhóm 13. TriceHSK hỗ trợ học từ vựng theo chủ đề, làm đề HSK, thi đấu PK 1 vs 1 và luyện phát âm.

- `fe_user/` chứa giao diện học viên Next.js và trang quản trị học liệu.
- `services/` chứa Identity, Content, Learning Progress, Realtime Game và AI Assessment.
- `btl/` chứa Docker Compose, cấu hình Gateway, OpenAPI, Postman và minh chứng kiểm thử.

## Chạy bản demo

Cài Node.js 24 và Docker Compose, sau đó chạy từ thư mục gốc:

```sh
cd btl
node setup.mjs
docker compose up -d --build --wait
```

Mở [TriceHSK trên máy local](http://127.0.0.1:18080). Xem tài khoản demo, cách chấm phát âm và lệnh thử lỗi trong [hướng dẫn bản BTL](btl/README.md).

## Triển khai giao diện trên Vercel

Import repo, chọn Next.js và đặt Root Directory là `fe_user`. Đặt `NEXT_PUBLIC_BTL_MODE=1` và `HSK_BTL_GATEWAY_URL` thành URL HTTPS của Gateway BTL để web kết nối tới các service. PostgreSQL, Redis, RabbitMQ, Gateway và năm service chạy theo [cấu hình Docker Compose](btl/compose.yaml).

[Dữ liệu API và hợp đồng OpenAPI](btl/openapi) · [Postman collection](btl/TriceHSK-BTL.postman_collection.json)

