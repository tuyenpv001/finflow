# FinFlow — Quản lý Thu Chi Cá Nhân (Mobile-First SPA)

FinFlow là ứng dụng web đơn trang (SPA) quản lý tài chính cá nhân theo hướng **Mobile-First**, chạy hoàn toàn trên trình duyệt với **HTML5, Tailwind CSS (CDN), Vanilla JS (ES6+ Modules), Lucide Icons (CDN) và Chart.js (CDN)**. Không cần Node.js, bundler hay server backend — sẵn sàng triển khai miễn phí lên **GitHub Pages**.

---

## 1. Tính năng chính

- **Bảo mật & Auth Guard cục bộ:**
  - Đăng ký/đăng nhập băm SHA-256 thông qua Web Crypto API.
  - Khóa tạm thời sau 5 lần đăng nhập sai liên tiếp (`LOCKOUT_DURATION_MINUTES = 5`).
  - Tự động khóa phiên sau **15 phút** không tương tác (`IDLE_TIMEOUT_MINUTES = 15`). Mặc định bật, tắt được theo từng thiết bị ở màn **Tôi**.
  - **Quên mật khẩu:** gửi email đặt lại qua Supabase Auth. Cần thêm địa chỉ trang vào **Authentication → URL Configuration → Redirect URLs** trong Supabase.
- **Tổng quan (Dashboard):**
  - Thẻ tổng số dư có nút ẩn/hiện riêng tư, tỷ lệ tiết kiệm, tổng thu/chi theo tháng.
  - Quản lý số dư theo từng ví (Tiền mặt, Ngân hàng, Ví điện tử...).
  - 5 giao dịch gần nhất; chạm vào một ví để xem giao dịch của ví đó.
- **Giao dịch (Transactions):**
  - Nhóm theo ngày, lọc theo loại và theo ví, tìm kiếm không cần gõ dấu.
- **Ghi chép nhanh (Transaction Modal):**
  - Bottom-sheet tối ưu thao tác một tay trên điện thoại, nhập tiền định dạng VNĐ trực tiếp và các mức gợi ý nhanh (`50k`, `100k`, `200k`, `500k`, `1tr`).
- **Báo cáo & Phân tích (Reports, `#report`):**
  - Biểu đồ Donut cơ cấu chi tiêu / thu nhập theo danh mục và biểu đồ cột xu hướng 6 tháng bằng Chart.js.
  - Thống kê dòng tiền ròng theo từng ví.
- **Lịch & Bảo Trì:**
  - Bầu trời đổi theo giờ thật, đếm ngược tới việc tiếp theo và bấm xong ngay tại đó.
  - Biểu đồ việc xong 14 ngày, tâm trạng mỗi ngày, vòng nhắc bảo trì định kỳ (nút **Đã làm** tính lại chu kỳ).
- **Học tập:**
  - **Vào màn:** mỗi màn khoảng 8 thẻ, thẻ sắp quên hỏi trước, thẻ sai và thẻ mới quay lại sau vài câu. Thẻ mới được đoán trước rồi mới xem đáp án.
  - Câu hỏi đổi kiểu liên tục (đúng/sai, chọn đáp án, điền chỗ trống, ghép câu, ghép cặp, trả lời nhanh), khó dần theo độ nhớ của từng thẻ. Đúng liền 4 câu được nhân đôi điểm, 8 câu nhân ba.
  - **Chớp nhoáng 60 giây:** vuốt đúng/sai, đua với kỷ lục của mình.
  - Xong 3 việc trong ngày thì mở rương nhận bộ màu mới. Cấp độ, hạng từng bộ thẻ và số rương đều tính từ nhật ký học, không cần thêm bảng. Màu đang dùng, số rương đã mở và kỷ lục chỉ lưu trên máy.
  - Luật nhớ và ra câu hỏi ở `js/rules/study.engine.js`, luật chơi ở `js/rules/study.game.js`.
- **Sổ Đánh Giá:**
  - **Có nên mua không?** trả lời ngay từ các đánh giá cũ; món vừa mua bên FinFlow hiện thành chồng thẻ để vuốt chấm.
- **Chuyển ứng dụng:** mỗi ô hiện tình trạng hôm nay (chỉ lưu dòng chữ ngắn trên máy, xóa khi đăng xuất).
- **Nhắc việc:** thông báo của hệ điều hành cho lịch, bảo trì và thẻ học sắp quên. Bật theo từng máy trong **Trung tâm thông báo**. Muốn nhận cả khi đã đóng ứng dụng thì làm mục 6.
- **Kế hoạch & Cài đặt (Plan & Settings):**
  - **Ngân sách:** Thiết lập hạn mức theo danh mục với 4 trạng thái cảnh báo (`An toàn`, `Cảnh báo >=70%`, `Nguy hiểm >=90%`, `Vượt hạn mức`).
  - **Mục tiêu tiết kiệm:** Theo dõi tiến độ và nạp tiền tích lũy.
  - **Sao lưu mã hóa AES-GCM:** Xuất/nhập tệp `.json` được mã hóa bằng mật khẩu và xuất tệp `.csv` tương thích Excel.

---

## 2. Kiến trúc 3 tầng

```text
/
├── index.html                  # Khung HTML & nạp CDN (Tailwind, Lucide, Chart.js)
├── README.md                   # Hướng dẫn chạy cục bộ & deploy GitHub Pages
├── css/custom.css              # CSS bổ sung
└── js/
    ├── app.js                  # Auth Guard, Idle Timeout 15p, SPA Router, State Orchestrator
    ├── rules/                  # Pure functions (không đụng DOM)
    │   ├── auth.rules.js       # Quy tắc mật khẩu, lockout, session timeout
    │   ├── finance.rules.js    # Tính toán chỉ số, phân tích danh mục, ngân sách, mục tiêu
    │   └── format.rules.js     # Định dạng tiền VNĐ, ngày tiếng Việt, tháng YYYY-MM
    ├── services/               # Giao tiếp trình duyệt
    │   ├── crypto.service.js   # Web Crypto SHA-256 & AES-GCM
    │   └── storage.service.js  # LocalStorage & session persistence
    └── ui/                     # Render DOM & bắt sự kiện người dùng
        ├── auth.ui.js
        ├── components.ui.js
        ├── dashboard.ui.js     # Tổng quan & lịch sử giao dịch
        ├── transaction.ui.js   # Modal thêm/sửa giao dịch
        ├── report.ui.js        # Biểu đồ Donut & xu hướng 6 tháng
        └── plan.ui.js          # Ngân sách, mục tiêu & cài đặt bảo mật
```

---

## 3. Chạy thử cục bộ (Local Development)

Vì ứng dụng sử dụng **ES6 Modules** (`<script type="module">`), trình duyệt sẽ chặn tải module nếu mở trực tiếp bằng đường dẫn `file://`. Hãy khởi chạy một static HTTP server bất kỳ tại thư mục gốc dự án:

- **Cách 1 — Python 3 (khuyên dùng, có sẵn trên Linux/macOS):**
  ```bash
  python3 -m http.server 8080
  ```
  Sau đó mở trình duyệt tại `http://localhost:8080`.

- **Cách 2 — VS Code Live Server:**
  Nhấp chuột phải vào `index.html` → chọn **Open with Live Server**.

- **Cách 3 — Node.js (`serve`):**
  ```bash
  npx serve .
  ```

---

## 4. Hướng dẫn đẩy code lên GitHub (`git push`)

1. Tạo một repository mới trên GitHub (ví dụ: `finflow`), **không** cần tick tạo sẵn README/gitignore nếu bạn đã có file ở local.
2. Mở terminal tại thư mục gốc của dự án và chạy lần lượt các lệnh sau:

   ```bash
   # Khởi tạo Git (bỏ qua nếu repo đã có thư mục .git)
   git init

   # Thêm toàn bộ file vào vùng staging
   git add .

   # Tạo commit đầu tiên
   git commit -m "feat: hoàn thiện ứng dụng FinFlow SPA"

   # Đổi tên nhánh mặc định thành main
   git branch -M main

   # Gắn địa chỉ remote GitHub (thay <username> và <repo> bằng của bạn)
   git remote add origin https://github.com/<username>/<repo>.git

   # Đẩy mã nguồn lên GitHub
   git push -u origin main
   ```

3. **Khi chỉnh sửa code về sau**, chỉ cần chạy:
   ```bash
   git add .
   git commit -m "chore: cập nhật tính năng"
   git push
   ```

---

## 5. Hướng dẫn bật GitHub Pages

1. Truy cập repository của bạn trên GitHub.
2. Chọn tab **Settings** (góc trên bên phải thanh điều hướng repo).
3. Ở menu bên trái, kéo xuống mục **Code and automation** → chọn **Pages**.
4. Tại phần **Build and deployment**:
   - **Source:** chọn **Deploy from a branch**.
   - **Branch:** chọn nhánh **`main`** và thư mục **`/ (root)`**.
   - Nhấn nút **Save**.
5. Chờ khoảng 1–2 phút để GitHub Actions hoàn tất build tĩnh (`pages build and deployment`).
6. Tải lại trang **Settings → Pages**, đường dẫn trang web của bạn sẽ hiển thị ở đầu trang:
   ```text
   https://<username>.github.io/<repo>/
   ```

> **Lưu ý về HTTPS & Web Crypto API:**
> Tính năng băm mật khẩu (`SHA-256`) và sao lưu mã hóa (`AES-GCM`) sử dụng `window.crypto.subtle`, vốn yêu cầu ngữ cảnh bảo mật (HTTPS hoặc `localhost`). GitHub Pages tự động cấp **HTTPS**, nên toàn bộ tính năng bảo mật của FinFlow sẽ hoạt động ngay mà không cần cấu hình thêm.
>
> **Mẹo dùng trên điện thoại:** Mở link GitHub Pages bằng Safari (iOS) hoặc Chrome (Android) → chọn **Thêm vào Màn hình chính (Add to Home Screen)** để trải nghiệm như một ứng dụng di động độc lập.

---

## 6. Gửi nhắc việc khi ứng dụng đã đóng

Chỉ cần làm một lần. Cần chạy `os_notifications_schema.sql` trước nếu chưa có các bảng `os_*`.

1. Mở `supabase/.env.push`, đổi `VAPID_SUBJECT` thành địa chỉ trang web của bạn. File này chứa khóa riêng và đã được Git bỏ qua; hãy cất một bản ở nơi an toàn.
2. Triển khai Edge Function:
   ```bash
   npx supabase login
   npx supabase secrets set --env-file supabase/.env.push --project-ref qscrkpjprkkvcuvkrvyk
   npx supabase functions deploy send-reminders --no-verify-jwt --project-ref qscrkpjprkkvcuvkrvyk
   ```
   `--no-verify-jwt` là cần thiết vì function tự kiểm tra `CRON_SECRET`.
3. Mở `supabase_push_cron.sql`, dán vào **SQL Editor** của Supabase, thay `<CRON_SECRET>` bằng giá trị trong `supabase/.env.push` rồi chạy.
4. Đưa mã mới lên trang web, mở ứng dụng trên điện thoại → **Trung tâm thông báo** → **Bật nhắc việc**. Trên iPhone phải thêm vào Màn hình chính trước và mở từ biểu tượng đó.
5. Thử: tạo một việc bắt đầu sau khoảng 40 phút, đóng ứng dụng. Thông báo sẽ đến trước giờ bắt đầu 25–30 phút, nếu không rơi vào giờ yên lặng.

Sửa `js/rules/` hoặc `supabase/src/` thì phải đóng gói lại (lệnh ở đầu `supabase/src/send-reminders.js`) và triển khai lại.
