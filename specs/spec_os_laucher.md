Hãy thiết lập kiến trúc **Life OS Shell (Multi-App Independent Switcher)** cho dự án hiện tại trước khi triển khai chi tiết các ứng dụng mới.


### 1. Kiến trúc mục tiêu (OS Shell + 4 Independent Apps)
- **Nguyên tắc:** Không dùng 1 thanh Bottom Nav chung cho cả 4 ứng dụng. Mỗi ứng dụng (`finflow`, `calendar`, `study`, `reviews`) sở hữu 100% Viewport, Theme riêng (Sáng/Tối), Header riêng và thanh điều hướng riêng.
- **Tạo module điều phối `js/core/os-shell.js`:**
  - Quản lý trạng thái `activeApp` (`'finflow' | 'calendar' | 'study' | 'reviews'`, mặc định `'finflow'`), lưu vào `localStorage` để F5 vẫn giữ đúng app đang mở.
  - Cung cấp hàm dùng chung `renderOsSwitcherButton(theme)` (`theme = 'light' | 'dark'`) tạo nút vuông `36×36px` (`rounded-[6px]`, icon `layout-grid`) đặt ở góc trên bên trái Header của mọi ứng dụng.
  - Quản lý **OS App Switcher Overlay** (`#os-switcher-overlay`, `z-50`, bo góc `rounded-[6px]`): trượt lên ở Mobile / giữa màn hình ở Desktop, hiển thị lưới 2 cột gồm 4 thẻ ứng dụng (Thu Chi FinFlow, Lịch & Bảo Trì, Học Tập Reels nền đen `#050505` chữ `#CCFF00`, Sổ Đánh Giá).
  - Cung cấp hàm `switchApp(appKey)` thực hiện **Unmount/Hide** app cũ và **Mount/Show** app mới tức thì kèm hiệu ứng fade/scale nhẹ (`180ms`), đồng thời cập nhật màu nền `<body>` theo theme của app đang mở.

### 2. Phạm vi cập nhật giao diện (Tạm thời để Placeholder cho 3 app mới)
- **`index.html` & `js/app.js`:**
  - Bọc toàn bộ giao diện **FinFlow hiện tại** vào container riêng (`#app-container-finflow`) và gắn nút `⊞` (`renderOsSwitcherButton('light')`) vào góc trên bên trái Header của FinFlow. **Không làm thay đổi hay hỏng bất kỳ tính năng hiện có nào của FinFlow.**
  - Tạo container riêng (`#os-external-app-root`) để mount 3 ứng dụng còn lại khi chuyển sang.
- **Tạo 3 file UI placeholder tối giản (chưa code logic/Supabase):**
  - `js/ui/calendar.ui.js`: Render Header riêng (có nút `⊞` theme `light` + tiêu đề `Lịch & Bảo Trì`) và 1 thẻ text placeholder giữa màn hình.
  - `js/ui/study.ui.js`: Render nền đen tuyền `#050505`, Header riêng (có nút `⊞` theme `dark` + tiêu đề `Học Tập Reels` màu `#CCFF00`) và 1 thẻ text placeholder để test chuyển đổi Theme Sáng <-> Tối.
  - `js/ui/review.ui.js`: Render Header riêng (có nút `⊞` theme `light` + tiêu đề `Sổ Đánh Giá`) và 1 thẻ text placeholder.

### 3. Ràng buộc kỹ thuật
- Sửa trực tiếp từng file nguồn, không dùng script sinh file.
- Chuẩn Mobile-First: bo góc đồng nhất `rounded-[6px]`, cỡ chữ tối thiểu `13px–16px`, mọi nút/label có `whitespace-nowrap shrink-0`, `body` có `overflow-x-hidden`.
- Không đụng vào Supabase hay tạo file rules ở lượt này.