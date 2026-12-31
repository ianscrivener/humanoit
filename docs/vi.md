# Giao diện Humanoit bằng tiếng Việt

Ngôn ngữ mặc định là tiếng Anh. Để chuyển sang tiếng Việt, mở **Cài đặt → Chung → Editor** (Settings → General → Editor), chọn **Tiếng Việt** ở mục **Ngôn ngữ** (Language), rồi bấm **Lưu** (Save). Giao diện đổi ngay mà không cần tải lại dự án, và trình duyệt sẽ nhớ lựa chọn của bạn. Bấm **Hủy** (Cancel) để hủy thay đổi.

## Chạy cục bộ

Dùng Node.js 22.12 trở lên. Chuẩn bị trước thư mục tài nguyên riêng theo [hướng dẫn xem trước trên trình duyệt](packages.md#browser-preview), rồi điền `HUMANOIT_PREVIEW_HOME` trong file `.env.local` ở thư mục gốc của repo bằng đường dẫn tuyệt đối tới thư mục đó. Giữ tài nguyên riêng ngoài repo. Sau đó chạy các lệnh sau từ thư mục gốc của repo.

```sh
npm ci
npm run dev
```

Mở [editor cục bộ](http://localhost:5848/) bằng Chrome hoặc Edge trên máy tính, rồi bấm **New Project**. Lần đầu dùng, trình duyệt sẽ tải khoảng 83 MB dữ liệu nhân vật. Bản xem trước trên trình duyệt không cần Companion. Các công cụ cục bộ như mô phỏng vải cần [thiết lập Companion](companion.md#optional-models-and-solvers) riêng.

## Phần đã dịch

Bản dịch bao gồm các bảng điều khiển thông thường, gợi ý, cài đặt và tùy chọn xuất file. Trang ủy quyền Companion, một số công cụ chuyên biệt, ghi chú của bên thứ ba và một số thông báo lỗi vẫn bằng tiếng Anh. Với giấy phép, văn bản gốc là bản có hiệu lực.

## Sửa bản dịch

Các cụm từ nằm trong [vi.json](../src/app/i18n/vi.json). Nhãn được ghép khi chạy, chẳng hạn nhãn chứa số, tuân theo quy tắc trong [vi.js](../src/app/i18n/vi.js). Giữ nguyên định danh chương trình, phím tắt, đơn vị và phần mở rộng file.

Chạy `npm run test:public` để kiểm tra các cụm từ.
