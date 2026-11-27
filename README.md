# Điểm Chung

Ứng dụng React dạng PWA để ghi điểm cho nhóm chơi. Có thể chạy thử cục bộ ngay; dữ liệu demo được lưu trong trình duyệt. Để nhiều điện thoại dùng chung dữ liệu, cấu hình Supabase theo các bước bên dưới.

## Chạy ứng dụng

```sh
npm install
npm run dev
```

## Bật đồng bộ nhóm qua Supabase

1. Tạo một project Supabase miễn phí.
2. Trong Authentication → Sign In / Providers, bật **Anonymous Sign-Ins**.
3. Mở SQL Editor và chạy toàn bộ `supabase/schema.sql`.
4. Sao chép `.env.example` thành `.env`, điền Project URL và publishable/anon key của project.
5. Khởi động lại ứng dụng. Mở menu → Kết nối để tạo phòng; các điện thoại khác nhập mã phòng hoặc mở đường link chia sẻ.

Không cần người dùng tạo tài khoản. Supabase tạo một phiên ẩn danh riêng cho mỗi thiết bị; RLS chỉ cho phiên đã tham gia phòng đọc dữ liệu, còn các thay đổi đi qua RPC có kiểm tra thành viên. Mã phòng nên chỉ chia sẻ trong nhóm.

## Quy tắc điểm

- Bật/tắt người tham gia trong **Quản lý thành viên**. Bảng ghi điểm luôn hiển thị các thành viên đang bật (`active: true`); thay đổi được áp dụng ngay.
- Mỗi lượt nhập `n−1` điểm thì điểm thành viên cuối tự cân bằng, ô đó vẫn chỉnh sửa được. Bấm **Thêm lượt** để chốt: nếu đã nhập ít hơn `n−1` điểm, tổng các điểm đã nhập phải bằng 0; các ô còn trống sẽ thành 0.
- Thay đổi được lưu tự động; reset chốt phiên hiện tại vào lịch sử rồi tạo phiên mới.
- Dữ liệu trên thiết bị vẫn hoạt động cục bộ nếu chưa cấu hình Supabase.

## Điện thoại

Đây là PWA. Khi được host bằng HTTPS, mở link trên Android/iOS để dùng; có thể thêm ra màn hình chính nếu muốn. Không cần cài qua cửa hàng ứng dụng.
