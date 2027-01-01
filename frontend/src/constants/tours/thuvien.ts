/** Thư viện số: kệ sách → phòng đọc (hình minh hoạ) → đăng tải, đề xuất, thùng rác → tủ sách cá nhân */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { Tour, TourStep, TourViewer } from '../../types/tour';
import { chapter, d, part, step } from './shared';

const CARD = [d('library-card'), '#tour-library-shelf'];

const access = (v: TourViewer) => ({
  upload: v.has('LIB_UPLOAD'),
  edit: v.has('LIB_EDIT'),
  remove: v.has('LIB_DELETE'),
  parse: v.has('LIB_PARSE'),
  approve: v.isAdmin || v.has('APPROVAL_VALIDATE'),
  trash: v.has('LIB_TRASH_VIEW'),
  restore: v.has('LIB_RESTORE'),
  purge: v.has('LIB_PURGE'),
});

const shelf = (v: TourViewer): TourStep[] => {
  const { upload, edit, remove, approve } = access(v);
  return part('Kho thư viện',
    chapter('Làm quen', { path: ROUTE_PATHS.LIBRARY },
      step('t-intro', null, 'Thư viện dùng chung của Nhà trường',
        'Giáo trình, sách, tạp chí và công trình nghiên cứu được số hoá và bày như kệ sách thật.',
        { note: 'Đây là thư viện công khai: không chứa tài liệu Mật hay lưu hành nội bộ.' }),
      step('t-hero', ['#tour-library-hero'], 'Các nút ở đầu trang',
        'Mọi việc của thư viện bắt đầu từ đây.',
        {
          points: [
            ['Tủ sách cá nhân', 'Sách đang đọc, đã đọc và yêu thích của đồng chí.'],
            (upload || edit || approve) && ['Đề xuất chờ duyệt', 'Hồ sơ đăng mới, chỉnh sửa đang chờ; số trên nút là số chờ.'],
            upload && ['Đăng tải tài liệu', 'Đưa một tài liệu mới lên kệ.'],
          ],
        }),
      step('t-continue', [d('library-continue')], '"Tiếp tục đọc"',
        'Những cuốn đọc dở hiện ngay đầu trang kèm phần trăm đã đọc. Bấm một cuốn là về đúng trang; mũi tên để xem thêm, "Mở tủ sách cá nhân" để xem tất cả.',
        { optional: true }),
    ),
    chapter('Tìm sách', { path: ROUTE_PATHS.LIBRARY },
      step('t-search', ['.tour-library-search'], 'Ô tìm kiếm',
        'Gõ tên tài liệu, tác giả, mã hoặc nhà xuất bản; kệ đổi theo chữ vừa gõ.'),
      step('t-filters', ['.tour-library-unit', '.tour-library-year'], 'Lọc theo đơn vị và năm',
        'Chọn đơn vị quản lý sách hoặc năm xuất bản; dùng cùng ô tìm kiếm được.',
        { union: true }),
      step('t-sort', ['.tour-library-sort', 'button >> Tải lại'], 'Sắp xếp và tải lại',
        'Chọn thứ tự bày sách. Nút "Tải lại" lấy danh sách mới nhất.',
        {
          points: [
            ['Mới nhất', 'Sách vừa đưa lên đứng đầu.'],
            ['Đọc nhiều nhất', 'Theo số lượt mở đọc.'],
            ['Yêu thích nhất', 'Theo số lượt thả tim.'],
            ['Tên A → Z', 'Theo bảng chữ cái.'],
          ],
        }),
      step('t-categories', ['#tour-library-categories'], 'Chọn nhanh thể loại',
        'Mỗi nút một thể loại kèm số cuốn; nút "Yêu thích" lọc sách đã thả tim. Mũi tên hai bên để xem thêm.'),
      step('t-display', ['#tour-library-display'], 'Kệ sách hoặc danh sách',
        'Kệ sách hiện bìa lớn; danh sách gọn theo hàng, tiện tra nhiều cuốn.'),
    ),
    chapter('Sách trên kệ', { path: ROUTE_PATHS.LIBRARY },
      step('t-card', CARD, 'Đọc thông tin một cuốn',
        'Nhìn bìa là biết điều cơ bản.',
        {
          points: [
            ['Tem "Mới"', 'Sách đưa lên trong 7 ngày gần đây.'],
            ['Góc trên', 'Số trang của cuốn sách.'],
            ['Con mắt', 'Số lượt mở đọc.'],
            ['Trái tim', 'Số lượt yêu thích; bấm để thêm vào sách yêu thích của đồng chí.'],
          ],
        }),
      step('t-actions', [d('library-actions'), ...CARD], 'Nút trên mỗi cuốn',
        'Làm việc ngay trên kệ.',
        {
          points: [
            ['Đọc', 'Vào thẳng phòng đọc.'],
            ['Mũi tên xuống', 'Tải tệp PDF về (theo quyền tải).'],
            edit && ['Chỉnh sửa', 'Sửa biên mục: tên, thể loại, tác giả…'],
            remove && ['Thùng rác', 'Đưa sách khỏi kệ, còn khôi phục được.'],
          ],
        }),
      step('t-detail', [d('book-modal')], 'Bấm vào bìa để xem giới thiệu',
        'Cửa sổ mở ra bìa lớn, tóm tắt và thông tin xuất bản, giúp quyết định có nên đọc.',
        {
          open: [{ click: d('library-card'), until: d('book-modal'), close: '[aria-label="Đóng chi tiết sách"]' }],
          optional: true,
          figure: 'book-detail',
          points: [['Đọc sách', 'Đọc dở thì nút đổi thành "Đọc tiếp"; đọc xong thì "Đọc lại".']],
        }),
      step('t-paging', ['#tour-library-paging', '#tour-library-shelf'], 'Cuối kệ sách',
        'Ghi tổng số tài liệu; trên 30 cuốn thì hiện thanh chuyển trang ở đây.'),
    ),
  );
};

const reader = (v: TourViewer): TourStep[] =>
  part('Phòng đọc',
    chapter('Đọc sách', { path: ROUTE_PATHS.LIBRARY },
      step('r-flip', null, 'Lật trang như sách giấy',
        'Bấm "Đọc" là phòng đọc mở ngay trên màn hình, trang lật ba chiều. Đây là hình minh hoạ.',
        {
          figure: 'book-flip',
          points: [
            ['Lật trang', 'Mũi tên hai bên, kéo mép trang, hoặc vuốt ngang trên iPad.'],
            ['Đến trang bất kỳ', 'Gõ số trang rồi Enter, hoặc kéo thanh trượt ở đáy.'],
            ['Trở ra', 'Nút "Thư viện" hoặc phím Esc.'],
            ['Nhớ trang', 'Lần sau mở lại đúng trang đang dở.'],
          ],
        }),
      step('r-modes', null, 'Các kiểu xem trang',
        'Đổi kiểu bất cứ lúc nào, sách vẫn giữ trang đang đọc.',
        {
          figure: 'reader-modes',
          points: [
            ['Một trang', 'Chữ to, hợp iPad cầm dọc.'],
            ['Hai trang', 'Như sách đang mở, hợp màn hình rộng.'],
            ['Cuộn dọc', 'Đọc liền mạch, bôi đen được chữ.'],
            ['Lưới trang', 'Xem ảnh thu nhỏ mọi trang rồi bấm chọn.'],
          ],
        }),
      step('r-find', null, 'Mục lục và tìm trong sách',
        'Mở mục lục để nhảy tới chương; kính lúp (hoặc Ctrl+F) tìm một từ trong cả cuốn, bấm kết quả để tới đúng trang.',
        { figure: 'reader-find', note: 'Sách chỉ là ảnh chụp trang thì có thể không tìm được chữ hay không có mục lục.' }),
      step('r-marks', null, 'Kẹp trang, ghi chú, thả tim',
        'Đánh dấu chỗ quan trọng để lần sau mở lại ngay.',
        {
          points: [
            ['Kẹp trang', 'Bấm nút kẹp trang hoặc phím B.'],
            ['Ghi chú', 'Mỗi kẹp trang ghi được tới 300 ký tự.'],
            ['Trái tim', 'Đưa cuốn đang đọc vào danh sách yêu thích.'],
          ],
        }),
      step('r-comfort', null, 'Chỉnh cho dễ đọc',
        'Ba màu nền riêng của phòng đọc, không ảnh hưởng trang khác.',
        {
          figure: 'reader-comfort',
          points: [
            ['Giấy ấm', 'Màu ngà, đỡ mỏi mắt khi đọc lâu.'],
            ['Phóng to', 'Nút cộng, trừ; chụm hai ngón trên iPad.'],
            ['Toàn màn hình', 'Phím F, ẩn thanh công cụ để tập trung.'],
          ],
        }),
      !v.pad && step('r-keys', null, 'Phím tắt trên máy tính',
        'Đọc cả cuốn mà không cần chạm chuột.',
        { figure: 'reader-keys' }),
    ),
  );

const manage = (v: TourViewer): TourStep[] => {
  const { upload, edit, parse, approve } = access(v);
  const form = [{
    click: '#tour-library-hero button >> Đăng tải tài liệu',
    until: d('libform-file'),
    close: '.qk7-lib-form-modal [aria-label="Đóng cửa sổ"]',
  }];
  const list = [{ click: '#tour-library-hero button >> Đề xuất chờ duyệt', until: d('proposals-modal'), close: d('proposals-close') }];
  const review = upload || edit || approve;
  if (!upload && !review) return [];
  return part('Quản lý kho',
    upload ? chapter('Đăng tải tài liệu', { path: ROUTE_PATHS.LIBRARY, open: form },
      step('up-button', ['#tour-library-hero button >> Đăng tải tài liệu'], 'Nút "Đăng tải tài liệu"',
        'Mở biểu mẫu đưa sách lên kệ. Hướng dẫn chỉ mở xem, không lưu gì.', { open: undefined }),
      step('up-head', [d('libform-head')], 'Lưu trực tiếp hay chờ duyệt',
        'Nhãn ở đầu biểu mẫu cho biết ngay: "Lưu trực tiếp" là lên kệ luôn, "Chờ phê duyệt" là cần người duyệt đồng ý.'),
      step('up-file', [d('libform-file')], 'Tệp tài liệu PDF',
        'Chọn tệp PDF, tối đa 50MB.',
        parse
          ? { points: [['Điền gợi ý tự động', 'Máy đọc nội dung PDF và gợi ý tên, tác giả, năm… đồng chí kiểm lại trước khi lưu.']] }
          : {}),
      step('up-cover', [d('libform-cover')], 'Ảnh bìa',
        'Mặc định lấy trang đầu làm bìa; muốn ảnh khác thì chọn JPG, PNG hoặc WebP tối đa 5 MB.'),
      step('up-info', [d('libform-info')], 'Thông tin biên mục',
        'Tên tài liệu và thể loại là bắt buộc; phần còn lại giúp tìm sách nhanh hơn.',
        {
          points: [
            ['Bắt buộc', 'Tên tài liệu, Thể loại.'],
            ['Tự đặt', 'Mã tài liệu.'],
            ['Nên điền', 'Tác giả, chủ biên; nhà xuất bản; năm; đơn vị quản lý; tóm tắt.'],
            ['Ghi chú gửi người duyệt', 'Có khi bản đăng phải chờ duyệt.'],
          ],
        }),
      step('up-footer', [d('libform-footer')], 'Lưu hoặc gửi duyệt',
        'Nút chính ghi "Lưu vào thư viện" hoặc "Gửi chờ duyệt" tùy quyền; "Hủy" để thoát.',
        { note: edit ? 'Sửa biên mục dùng chính biểu mẫu này, qua nút "Chỉnh sửa" trên mỗi cuốn.' : undefined }),
    ) : [],
    review ? chapter('Đề xuất chờ duyệt', { path: ROUTE_PATHS.LIBRARY },
      step('p-button', ['#tour-library-hero button >> Đề xuất chờ duyệt'], 'Nút "Đề xuất chờ duyệt"',
        'Nơi xem hồ sơ đang chờ. Bước sau mở hộp này.', { optional: true }),
      step('p-list', [d('proposals-modal')], 'Trong hộp đề xuất',
        'Mỗi đề xuất được so giữa dữ liệu đang lưu và dữ liệu đề nghị.',
        {
          open: list,
          optional: true,
          figure: 'doc-diff',
          points: [
            approve && ['Người duyệt', '"Từ chối" kèm lý do, hoặc "Phê duyệt"; không tự duyệt đề xuất của mình.'],
            ['Người gửi', 'Theo dõi và rút lại đề xuất ở "Gửi yêu cầu hỗ trợ".'],
            ['Danh sách trống', 'Không còn hồ sơ nào chờ.'],
          ],
        }),
    ) : [],
  );
};

const trash = (v: TourViewer): TourStep[] => {
  const { trash: canSee, restore, purge } = access(v);
  if (!canSee) return [];
  const tabs = '[aria-label="Chuyển giữa kho thư viện và thùng rác"]';
  const open = [{
    click: `${tabs} [role="tab"] >> Thùng rác`,
    until: 'button >> Dọn thùng rác',
    close: `${tabs} [role="tab"] >> Kho thư viện`,
  }];
  return part('Quản lý kho',
    chapter('Thùng rác thư viện', { path: ROUTE_PATHS.LIBRARY },
      step('tr-tabs', ['[aria-label="Chuyển giữa kho thư viện và thùng rác"]'], 'Kho thư viện và Thùng rác',
        'Sách bị gỡ hoặc bị từ chối nằm ở thẻ "Thùng rác", không mất ngay.',
        {
          points: [
            restore && ['Khôi phục', 'Đưa sách trở lại kệ.'],
            purge && ['Xóa vĩnh viễn', 'Bỏ hẳn, không lấy lại được.'],
            purge && ['Dọn thùng rác', 'Xóa hẳn mọi cuốn đang trong thùng.'],
          ],
        }),
      purge && step('tr-purge', ['button >> Dọn thùng rác'], 'Dọn thùng rác',
        'Luôn hỏi xác nhận trước khi xóa. Hướng dẫn chỉ chỉ chỗ, không bấm.', { open, optional: true }),
    ),
  );
};

const mine = (): TourStep[] =>
  part('Tủ sách cá nhân',
    chapter('Tủ sách của đồng chí', { path: ROUTE_PATHS.LIBRARY_READING },
      step('m-hero', [d('shelf-hero')], 'Tủ sách cá nhân',
        'Chỉ riêng đồng chí nhìn thấy: những gì đang đọc, đã đọc và yêu thích. Trang này đi từ "Kho thư viện" hoặc từ mục Thư viện số trên thanh đầu.'),
      step('m-tabs', ['[aria-label="Lọc tủ sách cá nhân"]'], 'Bốn ngăn',
        'Bấm một ngăn để xem riêng phần đó.',
        {
          points: [
            ['Đang đọc', 'Cuốn đọc dở.'],
            ['Đã đọc xong', 'Đọc đến trang cuối.'],
            ['Yêu thích', 'Cuốn đã thả tim.'],
            ['Tất cả đã đọc', 'Toàn bộ lịch sử đọc.'],
          ],
        }),
      step('m-history', ['ul[aria-label="Danh sách lịch sử đọc"]', 'ul[aria-label="Danh sách tài liệu yêu thích"]', d('shelf-hero')], 'Từng cuốn trong tủ',
        'Mỗi dòng ghi trang đang đọc, lần đọc gần nhất, trang xa nhất đã tới và các kẹp trang.',
        {
          points: [
            ['Đọc tiếp', 'Mở lại đúng trang.'],
            ['Xóa khỏi lịch sử', 'Có 5 giây để "Hoàn tác"; rê chuột lên để tạm dừng đếm.'],
            ['Bỏ yêu thích', 'Bấm trái tim; cũng hoàn tác được.'],
          ],
        }),
      step('m-back', [d('shelf-back')], 'Trở về kho thư viện', 'Bấm để quay lại kệ sách chung.'),
    ),
  );

export const thuvienTour = (v: TourViewer): Tour => {
  const { upload } = access(v);
  return {
    id: 'thuvien',
    name: 'Thư viện số',
    summary: upload ? 'Kệ sách, phòng đọc, đăng tải, đề xuất và tủ sách cá nhân' : 'Kệ sách, phòng đọc và tủ sách cá nhân',
    path: ROUTE_PATHS.LIBRARY,
    steps: [...shelf(v), ...reader(v), ...manage(v), ...trash(v), ...mine()],
  };
};
