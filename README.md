# Aff Studio

Web app chạy trên máy local để dựng video tiếp thị liên kết: viết kịch bản từ thông tin sản phẩm, dựng từng cảnh bằng Muse, kiểm tra lời, ghép video, chờ người duyệt, rồi xếp lịch đăng Reels lên page Facebook kèm link Shopee trong bình luận.

Tool lấy cảm hứng từ quy trình của KingMuse nhưng bỏ ba phần rủi ro nhất: quét và tải hàng loạt video của page khác, dựng lại y nguyên video người khác, và điều khiển trình duyệt để đăng bài. Xem mục "Giới hạn có chủ ý" bên dưới.

## Chạy

```bash
cp .env.example .env.local   # điền các khoá bạn có; chưa có khoá nào app vẫn chạy được
pnpm dev                     # web: http://127.0.0.1:3000 (chỉ nghe trên máy này)
pnpm worker                  # ở một cửa sổ terminal khác: xử lý việc nền
```

Lần đầu, bấm "Chạy thử dây chuyền" ở trang Tổng quan: app tạo một sản phẩm mẫu và dựng một video bằng hình giả, không cần khoá nào, để thấy từng công đoạn.

## Đường đi của một video

1. **Sản phẩm**: nhập tên, thông tin (nguồn dữ kiện duy nhất của kịch bản), ảnh, link tiếp thị.
2. **Góc nội dung** (tuỳ chọn): đưa vào một video bán hàng bạn thấy hay, bằng tệp hoặc link. App tách cảnh, nghe lời, nhờ Claude rút ra bộ khung (mỗi cảnh làm việc gì, quay kiểu gì) rồi xoá video. Bộ khung nào còn lặp lại lời video mẫu thì bị loại.
3. **Tạo video**: chọn một hay nhiều góc nội dung (mỗi góc một video khác lời), nhân vật, cách dựng.
4. **Kịch bản**: Claude viết tất cả các góc trong một lần gọi; bộ kiểm tra chặn con số không có trong thông tin sản phẩm, lời khẳng định tuyệt đối, lời quá dài so với 10 giây mỗi cảnh, và lời trùng video mẫu. Chưa có Claude thì kịch bản ghép từ mẫu.
5. **Dựng**: mỗi cảnh qua khung hình rồi clip. Ba cách: Muse tự động (kho tài khoản qua useapi.net), thủ công (app soạn prompt, bạn dán vào muse.ai và tải tệp về), chạy thử (hình giả).
6. **Kiểm tra**: Whisper nghe lại từng clip, so với lời thoại. Chưa cài thì cảnh được đánh dấu "chưa kiểm tra".
7. **Ghép**: cắt khoảng lặng cuối mỗi cảnh, đưa về 1080×1920, cân âm lượng, lấy dấu vân tay hình ảnh.
8. **Duyệt**: bắt buộc. Không duyệt được khi còn lỗi chặn, khi hình gần trùng video đã duyệt, hay khi là video chạy thử.
9. **Lịch đăng**: chia video vào khung giờ của từng page theo trần bài/ngày, khoảng cách tối thiểu và lịch khởi động của page mới. Page có token: tải lên ngay, Meta giữ lịch, sau giờ đăng app gắn link vào bình luận. Page không token: app xuất gói đăng tay.

## Lệnh

| Lệnh | Việc |
|---|---|
| `pnpm test` | Chạy test (vitest), gồm một bài chạy trọn dây chuyền bằng provider giả |
| `pnpm typecheck` / `pnpm lint` / `pnpm build` | Kiểm tra kiểu / lint / build |
| `pnpm db:generate` | Sinh migration sau khi sửa `src/server/db/schema.ts` |
| `pnpm asr:setup` | Cài Whisper (mlx) để tự nghe lại lời; lần chạy đầu tải model khoảng 1,6 GB |
| `brew install yt-dlp` | Tuỳ chọn: để trang Góc nội dung nhận link video mẫu thay vì chỉ nhận tệp |
| `pnpm spike:muse <email> <ảnh-nhân-vật> <ảnh-sản-phẩm>` | Tạo 1 khung hình + 1 clip thật qua Muse |
| `FB_PAGE_ID=… FB_PAGE_TOKEN=… pnpm spike:facebook <video.mp4> [--dang-that]` | Kiểm tra token; thêm `--dang-that` để đăng 1 Reel thử |
| `pnpm spike:shopee <link-sản-phẩm>` | Tạo link có Sub-ID + đọc báo cáo |

Claude API: chạy `ant auth login` (đăng nhập bằng trình duyệt), hoặc đặt `ANTHROPIC_API_KEY` trong `.env.local`. Kịch bản dùng model `claude-opus-5-5`, có bật dự phòng phía server khi model chính từ chối.

## Trạng thái

**Đã chạy thật trên máy này** (test tự động và đi thử trên trình duyệt): toàn bộ dây chuyền với provider giả; dựng thủ công; cổng duyệt; xếp lịch; xuất gói đăng tay; chặn truy cập từ tên miền lạ; nhận video mẫu, tách cảnh, cắt khung hình và xoá tệp sau khi phân tích.

**Viết theo tài liệu, chưa chạy với dịch vụ thật** (chỉ mới test với HTTP giả): Muse qua useapi.net, đăng Reel và comment qua Graph API, tạo link qua Shopee Open API, viết kịch bản bằng Claude, rút bộ khung video mẫu bằng Claude (mới test với bộ phân tích giả), tải video mẫu theo link bằng yt-dlp, nghe lại lời bằng Whisper. Chạy ba spike ở trên và một video thật trước khi tin vào các phần này.

**Chưa làm**: lấy thông tin sản phẩm tự động từ link Shopee; báo cáo hoa hồng theo Sub-ID; nhạc nền và phụ đề.

## Giới hạn có chủ ý

- Không quét kênh hay tải hàng loạt video của page khác, không dựng lại y nguyên video người khác. Video mẫu là từng video bạn tự chọn (tối đa 10 mỗi lần gửi, mỗi link đúng một video công khai, không dùng phiên đăng nhập của bạn). Khung hình và lời của nó được gửi cho Claude một lần để rút bộ khung rồi bị xoá; bộ viết kịch bản chỉ nhận bộ khung, không bao giờ nhận lời hay hình của video mẫu.
- Không có phần né phát hiện (giả fingerprint, vượt captcha, xoay proxy). Tài khoản Muse bị từ chối thì app cho nghỉ và chuyển tài khoản khác; page bị Meta hạn chế thì app tạm dừng page.
- Tối đa 5 bài/page/ngày dù Meta cho 30; mỗi video chỉ lên một page.
- Mọi bài đều có dòng công bố link tiếp thị; nhãn "hình ảnh tạo bằng AI" bật mặc định.

## Cấu trúc

```
src/app/                  giao diện (Next.js App Router) + server actions (actions.ts)
src/proxy.ts              chỉ nhận request từ chính máy này (chống DNS rebinding)
src/server/db/            schema Drizzle, kết nối SQLite (data/app.db)
src/server/jobs/          hàng đợi bền, worker, handler theo loại việc
src/server/pipeline/      video mẫu, kịch bản, kiểm tra kịch bản, dựng cảnh, QC, ghép, duyệt, xếp lịch, đăng
src/server/providers/     video (Muse, giả) · llm (Claude, mẫu) · asr · download (yt-dlp) · facebook · shopee
src/server/media/         ffmpeg, tách cảnh, lưu tệp, dấu vân tay video
sidecar/asr/              Whisper (mlx) chạy bằng uv
scripts/spikes/           script kiểm chứng với dịch vụ thật
data/                     sqlite, media, gói xuất, khoá mã hoá (không commit)
```

## Ghi chú khi sửa code

- Dự án bật Cache Components của Next.js 16. Hàm đọc dữ liệu phải gọi `await connection()` trước khi truy vấn (xem `src/server/queries.ts`) và component dùng nó phải nằm trong `<Suspense>`. Đọc `node_modules/next/dist/docs/` trước khi dùng API của Next.
- Mọi server action đi qua `act()` trong `actions.ts`, hàm này gọi `assertLocalRequest()`.
- Việc gọi dịch vụ ngoài phải chạy lại được mà không làm hai lần: lưu mã việc/mã Reel vào DB ngay khi nhận, rồi dùng `DeferJob` để hỏi kết quả ở lượt sau (xem `pipeline/build.ts`, `pipeline/publish.ts`).
- Token page và email tài khoản Muse lưu trong DB ở dạng mã hoá (`src/server/crypto.ts`). Không ghi token vào `event_log` hay console. Mật khẩu Muse chỉ chuyển cho useapi.net lúc thêm tài khoản, không lưu trên máy.
