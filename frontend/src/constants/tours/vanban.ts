/** Văn bản số: kho chung → văn bản đơn vị → đăng tải, tiếp nhận và duyệt đề xuất (chỉ phần tài khoản được vào) */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { Tour, TourStep, TourViewer } from '../../types/tour';
import { chapter, d, part, step } from './shared';

const POLICY = '[aria-label="Quy chế an ninh dữ liệu Trường Quân sự Quân khu 7"]';

const access = (v: TourViewer) => ({
  upload: v.has('DOC_UPLOAD'),
  edit: v.has('DOC_EDIT'),
  remove: v.has('DOC_DELETE'),
  desk: ['DOC_UPLOAD', 'DOC_EDIT', 'DOC_DELETE', 'DOC_PARSE'].some(v.has),
  approve: v.isAdmin || v.has('APPROVAL_VALIDATE'),
});

const commonStore = (v: TourViewer): TourStep[] => {
  const { desk } = access(v);
  return part('Kho dữ liệu chung',
    chapter('Làm quen', { path: ROUTE_PATHS.PORTAL },
      step('v-intro', null, 'Văn bản số làm việc thế nào',
        'Đây là kho văn bản điện tử của Nhà trường. Một văn bản đi từ lúc đưa vào đến lúc được đọc qua bốn chặng, và chương này giúp đồng chí nắm cả bốn.',
        {
          points: [
            ['Tiếp nhận', 'Tải tệp PDF lên, máy đọc và điền sẵn thông tin.'],
            ['Kiểm tra', 'Người đăng soát lại; thao tác cần duyệt thì chờ cấp trên.'],
            ['Lưu trữ', 'Văn bản vào kho theo đơn vị, thể loại và cấp mật.'],
            ['Tra cứu', 'Ai đủ cấp mật mới thấy và mở được.'],
          ],
          note: desk ? 'Đồng chí có quyền đưa văn bản vào kho; phần cuối hướng dẫn nói kỹ việc đó.' : undefined,
        }),
      step('v-scope', ['#tour-security-banner'], 'Cấp mật quyết định đồng chí thấy gì',
        `Dải này ghi cấp cao nhất tài khoản đang được xem: ${v.clearanceName}. Văn bản cao hơn cấp đó không mở được.`,
        {
          figure: 'clearance',
          points: [
            ['Cấp 1, 2', 'Công khai, Nội bộ: xem và tải về khi đủ cấp.'],
            ['Cấp 3', 'Mật: phải quét vân tay, chỉ xem, không tải.'],
            ['Cấp 4, 5', 'Tối mật, Tuyệt mật: thêm mã PIN 6 số, chỉ xem.'],
          ],
        }),
      step('v-policy', [POLICY], 'Quy chế bảo mật',
        'Nút "Quy chế bảo mật" mở ba điều mọi quân nhân cam kết khi khai thác kho.',
        {
          open: [{ click: '#tour-security-banner button >> Quy chế bảo mật', until: POLICY, close: '[aria-label="Đóng quy chế an ninh (Esc)"]' }],
          points: [
            ['Điều 1', 'Không sao chép, chia sẻ quá quyền được giao.'],
            ['Điều 2', 'Địa chỉ máy, thời gian, người xem và tệp được ghi nhật ký suốt 24/7.'],
            ['Điều 3', 'Tài liệu từ Mật trở lên xử lý đúng quy định bí mật nhà nước.'],
          ],
        }),
      step('v-stats-toggle', ['#tour-stats-toggle'], 'Ẩn hoặc hiện khung thống kê',
        'Các thẻ số và biểu đồ sắp giới thiệu nằm chung một khung. Lúc chỉ cần tìm văn bản, bấm để thu lại; bấm lần nữa để mở.'),
    ),
    chapter('Bốn thẻ chỉ số', { path: ROUTE_PATHS.PORTAL },
      step('v-kpi', ['#tour-kpi-cards'], 'Cách đọc một thẻ chỉ số',
        'Bốn thẻ cùng một bố cục như hình dưới. Đọc được một thẻ là đọc được cả bốn. Bấm vào thẻ còn lọc ngay danh sách.',
        { figure: 'kpi-card' }),
      step('v-kpi-total', ['#tour-kpi-cards > :nth-child(1)'], 'Tổng văn bản toàn trường',
        'Số văn bản trong kho mà tài khoản đồng chí nhìn thấy.',
        {
          points: [
            ['Nhãn góc', '"+N mới" là số văn bản thêm trong 30 ngày; "Kho sẵn sàng" là chưa có văn bản mới.'],
            ['Phổ thông', 'Phần văn bản Cấp 1 và 2 trong toàn kho.'],
            ['Dung lượng', 'Tổng kích thước các tệp đang lưu.'],
            ['Bấm vào thẻ', 'Bỏ mọi bộ lọc, hiện lại tất cả.'],
          ],
        }),
      step('v-kpi-units', ['#tour-kpi-cards > :nth-child(2)'], 'Tiến độ số hoá phòng ban',
        'Bao nhiêu đơn vị đã đưa ít nhất một văn bản lên, trên tổng số đơn vị.',
        {
          points: [
            ['% tham gia', 'Đủ 100% thì thẻ chuyển xanh.'],
            ['Dòng đỏ', 'Số đơn vị chưa có văn bản nào, cần đôn đốc.'],
          ],
        }),
      step('v-kpi-access', ['#tour-kpi-cards > :nth-child(3)'], 'Quyền khai thác của bạn',
        'Trong số văn bản hiện có, tài khoản này mở được bao nhiêu.',
        {
          points: [
            ['% khả dụng', 'Số mở được chia cho tổng số.'],
            ['Hồ sơ Mật+', 'Số văn bản từ Cấp 3 trở lên, cần quét vân tay.'],
            ['Bấm vào thẻ', 'Lọc theo cấp cao nhất được xem; bấm lần nữa để bỏ.'],
          ],
        }),
      step('v-kpi-standard', ['#tour-kpi-cards > :nth-child(4)'], 'Chuẩn hoá phân bổ văn bản',
        'Tỷ lệ văn bản đã ghi đủ đơn vị ban hành và thể loại. Càng cao thì tìm và lọc càng chính xác.',
        {
          points: [
            ['N/N chuẩn', 'Số văn bản đủ thông tin trên tổng số.'],
            ['Cập nhật cuối', 'Ngày ban hành của văn bản mới nhất.'],
          ],
        }),
    ),
    chapter('Biểu đồ toàn trường', { path: ROUTE_PATHS.PORTAL },
      step('v-ranking', ['#tour-ranking-head'], 'Bảng thi đua số hoá theo đơn vị',
        'Xếp hạng đơn vị theo số văn bản đã đưa lên. Ba ô đầu là ba đơn vị dẫn đầu.',
        {
          points: [
            ['Tất cả', 'Liệt kê mọi đơn vị, kể cả đơn vị chưa nộp.'],
            ['Đã nộp', 'Chỉ giữ đơn vị đã có văn bản.'],
          ],
        }),
      step('v-groups', ['#tour-ranking-groups'], 'Ba nhóm tiến độ',
        'Thanh chia đơn vị thành ba nhóm theo số văn bản; đoạn màu dài hơn là nhóm đông hơn.',
        {
          points: [
            ['Xanh lá', 'Đạt chuẩn: từ 3 văn bản trở lên.'],
            ['Vàng', 'Cần bổ sung: 1 hoặc 2 văn bản.'],
            ['Đỏ', 'Chưa nộp văn bản nào.'],
          ],
        }),
      step('v-bullet', ['#tour-ranking-list'], 'Thanh của từng đơn vị',
        'Vạch đứt là chỉ tiêu 3 văn bản: thanh vượt vạch là đạt.',
        {
          figure: 'bullet',
          points: [
            ['Đoạn xanh dương', 'Phần văn bản từ Cấp 3 (Mật) trở lên.'],
            ['Bấm một đơn vị', 'Danh sách phía dưới chỉ còn văn bản của đơn vị đó.'],
          ],
        }),
      step('v-donut', ['#tour-document-breakdown'], 'Cơ cấu văn bản (vòng tròn)',
        'Kho gồm những loại gì, mỗi loại chiếm bao nhiêu phần trăm. Số ở giữa là tổng.',
        {
          points: [
            ['Thể loại', 'Quyết định, kế hoạch, báo cáo, công văn…'],
            ['Độ mật', 'Chia theo năm cấp bảo mật.'],
            ['Rê chuột', 'Tâm vòng hiện số lượng và phần trăm.'],
            ['Bấm một loại', 'Lọc ngay danh sách theo loại đó.'],
          ],
        }),
      step('v-trend', ['#tour-monthly-trend'], 'Xu hướng số hoá theo tháng',
        'Sáu tháng gần nhất; số tại mỗi điểm là số văn bản của tháng. Đường đi lên là tháng sau nhiều hơn tháng trước.'),
      step('v-trend-stats', ['#tour-trend-stats'], 'Ba con số đi kèm',
        'Nói gọn kết quả của biểu đồ, không phải dò từng tháng.',
        {
          points: [
            ['Tháng cao điểm', 'Tháng nhiều văn bản nhất và số lượng.'],
            ['Trung bình', 'Số văn bản bình quân mỗi tháng.'],
            ['Bổ sung 30 ngày', 'Số văn bản vừa thêm trong 30 ngày.'],
          ],
        }),
    ),
    chapter('Tìm và lọc', { path: ROUTE_PATHS.PORTAL },
      step('v-search', ['#portal-search-input'], 'Tìm theo số hiệu hoặc nội dung',
        'Gõ số hiệu hay vài chữ trong trích yếu; danh sách tự lọc khi ngừng gõ, không cần bấm nút.'),
      step('v-selects', ['#portal-doc-type-select', '#portal-unit-select', '#portal-level-select'], 'Ba ô chọn thu hẹp danh sách',
        'Dùng riêng hoặc kết hợp; danh sách chỉ giữ văn bản thoả mọi điều kiện.',
        {
          union: true,
          points: [
            ['Loại văn bản', 'Quyết định, báo cáo, biên bản…'],
            ['Đơn vị', 'Nơi ban hành. Chọn Trường Quân sự Quân khu 7 thì có thêm ô chọn phòng ban.'],
            ['Mức bảo mật', 'Cấp của văn bản.'],
          ],
        }),
      step('v-dates', ['#tour-date-range'], 'Lọc theo khoảng ngày',
        'Chọn ngày bắt đầu và ngày kết thúc để chỉ xem văn bản ban hành trong khoảng đó.'),
      step('v-chips', ['#tour-level-chips'], 'Lọc nhanh theo cấp mật',
        'Mỗi nút một cấp, kèm số văn bản. Bấm "Tất cả" để trở lại.'),
      step('v-tools', ['#tour-view-tools'], 'Kiểu xem, xoá lọc, làm mới',
        'Đang lọc điều gì thì bên dưới hiện từng nhãn "Đang lọc theo"; bấm × để bỏ riêng một điều kiện.',
        {
          points: [
            ['Lưới hoặc bảng', 'Lưới thẻ dễ nhìn; bảng xem được nhiều dòng.'],
            ['Xóa bộ lọc', 'Bỏ mọi điều kiện.'],
            ['Làm mới', 'Tải lại dữ liệu mới nhất từ máy chủ.'],
          ],
        }),
    ),
    chapter('Đọc văn bản', { path: ROUTE_PATHS.PORTAL },
      step('v-card', ['#tour-document-card', '#tour-document-list'], 'Thông tin trên một văn bản',
        'Mỗi thẻ đủ thông tin để nhận ra trước khi mở.',
        {
          points: [
            ['Góc trên', 'Số hiệu (trái) và cấp mật (phải, mỗi cấp một màu).'],
            ['Giữa thẻ', 'Trích yếu và tóm tắt.'],
            ['Phần dưới', 'Thể loại, đơn vị, ngày ban hành, dung lượng.'],
            ['Khoá đỏ', '"Giới hạn quyền truy cập": văn bản cao hơn cấp của đồng chí.'],
          ],
          note: 'Trên 30 văn bản thì cuối danh sách có thanh chuyển trang.',
        }),
      step('v-gate', null, 'Trước khi một văn bản mật được mở',
        'Hệ thống kiểm tra lần lượt các lớp dưới đây. Thiếu lớp nào thì dừng ở đó.',
        { figure: 'doc-gate' }),
      step('v-open', ['#tour-document-card .qk7-ipad-touch-btn', '#tour-document-card', '#tour-document-list'], 'Mở xem và tải văn bản',
        'Bấm "Xem văn bản PDF" để mở toàn màn hình, không cần cài phần mềm. Nút mũi tên xuống để tải về (chỉ Cấp 1, 2).',
        {
          figure: 'document-viewer',
          points: [
            ['Phóng to', 'Nút cộng, trừ; bấm số phần trăm để về 100%.'],
            ['Bút dạ quang', 'Tô đánh dấu khi đang xem; Ctrl+Z để bỏ nét vừa tô.'],
            ['Đọc tiếp', 'Mở lại thì về đúng trang đang dở.'],
            ['Chữ chìm', 'Trang in họ tên người xem và giờ xem, chụp lại là biết ai.'],
            ['Đóng', 'Dấu X hoặc phím Esc.'],
          ],
          note: 'Hệ thống cảnh báo nếu đồng hồ máy đang dùng lệch giờ máy chủ.',
        }),
    ),
  );
};

const myUnit = (v: TourViewer): TourStep[] => {
  const { desk, approve } = access(v);
  return part('Văn bản đơn vị',
    chapter('Phạm vi đơn vị', { path: ROUTE_PATHS.MY_UNIT },
      step('u-banner', [d('unit-banner')], 'Văn bản của đơn vị đồng chí',
        `Gồm văn bản do ${v.unit || 'đơn vị đồng chí'} và các đơn vị trực thuộc ban hành, đúng theo cấp mật của đồng chí. Đây là chỗ lấy tài liệu của phòng mình để đọc, tải.`),
      approve && step('u-approve', ['#btn-unit-commander-approval'], 'Duyệt yêu cầu của đơn vị',
        'Mở danh sách đề xuất chỉnh sửa văn bản của đơn vị đang chờ đồng chí xét. Số trên nút là số đang chờ.',
        { optional: true }),
      step('u-stats', [d('unit-stats-toggle')], 'Ẩn hoặc hiện thống kê đơn vị',
        'Thu gọn khung số liệu khi chỉ cần tra danh sách.'),
    ),
    chapter('Số liệu đơn vị', { path: ROUTE_PATHS.MY_UNIT },
      step('u-kpi', [d('unit-kpi')], 'Bốn thẻ của đơn vị',
        'Bấm thẻ nào là danh sách bên dưới lọc theo thẻ đó.',
        {
          points: [
            ['Văn bản đơn vị', 'Tổng số, phần phổ thông, dung lượng. Bấm để bỏ lọc.'],
            ['Mật và Tối mật', 'Số hồ sơ Cấp 3 đến 5. Bấm để lọc từ Cấp 3.'],
            ['Quyền khai thác', 'Đồng chí mở được bao nhiêu; bao nhiêu vượt thẩm quyền.'],
            ['Chuẩn hóa và cập nhật', 'Tỷ lệ đủ thể loại, đơn vị; ngày mới nhất.'],
          ],
        }),
      step('u-gauges', [d('unit-gauges')], 'Ba đồng hồ sức khỏe kho đơn vị',
        'Cung tô màu là mức đang đạt, chấm vàng là mốc chỉ tiêu.',
        {
          figure: 'gauge',
          points: [
            ['Khai thác theo quyền', 'Phần kho đồng chí mở được; mốc 90%.'],
            ['Chuẩn hóa biên mục', 'Hồ sơ đủ đơn vị và thể loại; mốc 100%.'],
            ['Kiểm soát 2FA', 'Tỷ trọng Cấp 3–5 phải quét vân tay; mốc 30%.'],
          ],
          note: 'Thanh "Phân tầng độ mật" bên dưới chia kho theo cấp. Đang lọc thì có nút "Đặt lại bộ lọc".',
        }),
      step('u-levels', [d('unit-levels')], 'Phân bổ theo 5 cấp độ mật',
        'Mỗi cột là số văn bản của một cấp. Bấm vào cột để lọc danh sách, bấm lại để bỏ.'),
      step('u-types', [d('unit-types')], 'Cơ cấu theo thể loại',
        'Vòng tròn các thể loại của đơn vị. Bấm vào lát hoặc tên thể loại để lọc.'),
      step('u-trend', [d('unit-trend')], 'Xu hướng ban hành 6 tháng',
        'Nhịp cập nhật kho của đơn vị theo từng tháng, có đánh dấu tháng cao điểm.'),
      step('u-compare', [d('unit-compare')], 'Đối chiếu bộ phận trực thuộc',
        'Mỗi bộ phận hai cột: tổng văn bản và hồ sơ Mật trở lên. Bấm cột để lọc theo bộ phận.',
        { optional: true }),
    ),
    chapter('Lấy tài liệu của đơn vị', { path: ROUTE_PATHS.MY_UNIT },
      step('u-filters', [d('unit-filters')], 'Bộ lọc của đơn vị',
        'Chọn đúng bộ phận rồi thu hẹp theo nhu cầu.',
        {
          points: [
            ['Đơn vị', 'Chọn đơn vị trực thuộc được xem; tài khoản giới hạn thì ô này cố định.'],
            ['Tìm kiếm', 'Theo số hiệu hoặc trích yếu.'],
            ['Loại, mức bảo mật', 'Lọc theo thể loại và cấp mật.'],
            ['Khoảng ngày', 'Theo ngày ban hành.'],
          ],
        }),
      step('u-tools', [d('unit-tools')], 'Kiểu xem, xóa lọc, làm mới',
        'Đổi lưới hoặc bảng, bỏ mọi điều kiện, hoặc tải lại dữ liệu mới.'),
      step('u-chips', [d('unit-level-chips')], 'Lọc nhanh theo cấp mật',
        'Bấm một cấp để chỉ xem cấp đó; số bên cạnh là số văn bản.'),
      step('u-list', [d('unit-list')], 'Mở và tải tài liệu',
        'Bấm xem hoặc tải theo đúng cấp mật. Ở trang này chỉ xem và tải, không sửa, không xoá.',
        {
          note: desk
            ? 'Muốn sửa, xoá hay đưa văn bản mới vào, mở "Đăng tải và tiếp nhận" trong mục Văn bản số.'
            : 'Việc đăng, sửa văn bản do cán bộ được giao quyền thực hiện.',
        }),
    ),
  );
};

const desk = (v: TourViewer): TourStep[] => {
  const { upload, edit, remove, approve } = access(v);
  const form = [{ click: d('desk-upload'), until: d('upload-form'), close: d('upload-close') }];
  const list = [{ click: d('desk-proposals'), until: d('proposals-modal'), close: d('proposals-close') }];
  return part('Đăng tải và tiếp nhận',
    chapter('Trung tâm văn bản', { path: ROUTE_PATHS.DESK },
      step('k-hero', [d('desk-hero')], 'Trung tâm văn bản',
        'Nơi đưa văn bản vào kho và chăm sóc những văn bản đã đưa vào: tìm, xem, sửa, xoá theo quyền được giao.'),
    ),
    upload ? chapter('Tiếp nhận văn bản mới', { path: ROUTE_PATHS.DESK, open: form },
      step('k-upload', [d('desk-upload')], 'Nút "Tiếp Nhận Văn Bản Mới"',
        'Bấm nút này để đưa một văn bản vào kho. Bước tiếp theo hướng dẫn tự mở biểu mẫu và chỉ xem, không lưu gì cả.',
        { open: undefined }),
      step('k-form', [d('upload-form')], 'Biểu mẫu tiếp nhận',
        'Bên trái điền thông tin, bên phải xem chính trang văn bản để đối chiếu.'),
      step('k-file', [d('upload-file')], 'Bước 1: chọn tệp PDF',
        'Kéo thả hoặc bấm để chọn tệp PDF, tối đa 50MB.',
        { note: 'Hệ thống chỉ nhận PDF. Văn bản Word, Excel thì xuất ra PDF trước khi tải lên.' }),
      step('k-read', [d('upload-file')], 'Bước 2: máy tự đọc văn bản',
        'Chọn tệp xong, hệ thống đọc ngay trang đầu và điền sẵn các ô.',
        {
          figure: 'doc-reading',
          points: [
            ['PDF có sẵn chữ', 'Đọc thẳng lớp chữ trong tệp.'],
            ['PDF bản chụp', 'Nhận dạng chữ từng vùng bằng PaddleOCR và VietOCR; người ký lấy ở phần chữ ký, có khi ở trang cuối.'],
            ['Quá 2 phút', 'Dừng đọc, đồng chí nhập tay.'],
            ['Ô nghi ngờ', 'Báo "cần xem lại"; ô không đọc được thì để trống.'],
          ],
          note: 'Máy chỉ gợi ý. Người đăng phải đối chiếu từng ô trước khi lưu.',
        }),
      step('k-preview', [d('upload-preview'), d('upload-form')], 'Đối chiếu với bản gốc',
        'Trang PDF hiện ngay bên cạnh để so từng ô. Trên màn hình hẹp, chuyển qua lại giữa biểu mẫu và bản xem bằng thẻ phía trên.'),
      step('k-identity', [d('upload-identity')], 'Số hiệu và người ký',
        'Bắt buộc. Số hiệu ghi đúng như trên văn bản (ví dụ 125/QĐ-QK7).'),
      step('k-title', [d('upload-title')], 'Trích yếu nội dung',
        'Bắt buộc. Một hai câu nói đúng nội dung; đây là chữ được tìm kiếm nhiều nhất.'),
      step('k-class', [d('upload-class')], 'Loại văn bản và độ mật',
        'Bắt buộc cả hai. Độ mật chọn ở đây quyết định ai được mở văn bản, nên chọn đúng với dấu đóng trên bản gốc.'),
      step('k-unit', [d('upload-unit')], 'Đơn vị ban hành',
        'Bắt buộc. Chọn trên cây đơn vị; bấm dấu cộng để mở các đơn vị trực thuộc.'),
      step('k-date', [d('upload-date')], 'Ngày ban hành và ghi chú',
        'Ngày ban hành bắt buộc; tóm tắt ghi chú tuỳ chọn.'),
      step('k-checks', [d('upload-form')], 'Hệ thống tự kiểm tra trùng',
        'Trước khi cho lưu, tệp và số hiệu được so với kho và hàng chờ.',
        {
          points: [
            ['Trùng tệp (SHA-256)', 'Tệp y hệt đã có: muốn lưu phải đánh dấu "Tôi muốn ghi đè".'],
            ['Trùng số hiệu', 'Cảnh báo; vẫn lưu được nếu là văn bản sửa đổi, đính chính.'],
            ['Đang chờ duyệt', 'Đã có trong hàng chờ: phải xác nhận vẫn đăng.'],
          ],
        }),
      step('k-footer', [d('upload-footer')], 'Lưu trữ văn bản',
        'Nút "Lưu trữ văn bản" sáng khi đủ ô bắt buộc (*). Bấm xong còn một màn "Xác Nhận Dữ Liệu Văn Bản" để soát lần cuối. "Hủy bỏ" để thoát.',
        { note: 'Tuỳ cấu hình khoá bảo vệ, việc đăng hoặc sửa có thể phải chờ cấp trên duyệt; khi đó hệ thống báo và tạo yêu cầu trong "Gửi yêu cầu hỗ trợ".' }),
    ) : [],
    upload ? chapter('Sau khi lưu', { path: ROUTE_PATHS.DESK },
      step('k-after', null, 'Máy đọc toàn văn ở phía sau',
        'Lưu xong đồng chí làm việc khác được ngay. Máy chủ đọc toàn bộ các trang theo trình tự dưới đây.',
        {
          figure: 'doc-pipeline',
          note: 'Chỉ khi đọc đủ 100% số trang, văn bản mới được đưa cho Trợ lý AI tra cứu.',
        }),
    ) : [],
    chapter('Tìm và lọc', { path: ROUTE_PATHS.DESK },
      step('k-filters', [d('desk-filters')], 'Bộ lọc của trung tâm văn bản',
        'Lọc trước, thao tác sau.',
        {
          points: [
            ['Tìm kiếm', 'Theo số hiệu, trích yếu.'],
            ['Loại, đơn vị, mức bảo mật', 'Ba ô chọn; chọn Trường Quân sự thì có thêm ô phòng ban trực thuộc.'],
            ['Khoảng ngày', 'Theo ngày ban hành.'],
            ['Dải nút cấp mật', 'Lọc nhanh, kèm số văn bản đang hiển thị.'],
          ],
        }),
      step('k-tools', [d('desk-filter-tools')], 'Xóa bộ lọc và làm mới',
        '"Xóa bộ lọc" bỏ mọi điều kiện; "Làm mới" tải lại danh sách từ máy chủ.'),
    ),
    chapter('Danh sách và thao tác', { path: ROUTE_PATHS.DESK },
      step('k-table', [d('doc-table-head'), d('doc-table')], 'Các cột của danh sách',
        'Số hiệu, trích yếu, thể loại, đơn vị ban hành, ngày ban hành, độ mật, tệp đính kèm và thao tác.'),
      step('k-row', [d('doc-row-actions'), d('doc-table')], 'Nút thao tác trên mỗi dòng',
        'Chỉ hiện những nút đúng với quyền của đồng chí.',
        {
          points: [
            ['Con mắt', 'Xem trước văn bản ngay trong trang.'],
            ['Tải về', 'Khoá với văn bản từ Mật trở lên hoặc vượt cấp.'],
            edit && ['Chỉnh sửa', 'Mở biểu mẫu như khi đăng, kèm giá trị hiện tại; cần duyệt thì ghi rõ lý do.'],
            remove && ['Xóa', 'Vào thùng rác; không phải Quản trị viên thì gửi yêu cầu duyệt xoá.'],
          ],
          note: remove ? 'Khôi phục và xoá vĩnh viễn làm trong Thùng rác của cổng quản trị.' : undefined,
        }),
      step('k-paging', [d('doc-pagination')], 'Chuyển trang',
        'Mỗi trang 30 văn bản.', { optional: true }),
    ),
    approve ? chapter('Đề xuất chờ duyệt', { path: ROUTE_PATHS.DESK },
      step('k-prop-button', [d('desk-proposals')], 'Nút "Đề Xuất Chờ Duyệt"',
        'Con số trên nút là số đề xuất đăng mới hoặc chỉnh sửa đang chờ đồng chí.'),
      step('k-prop-list', [d('proposals-modal')], 'Nơi xét duyệt đề xuất',
        'Mỗi đề xuất được so từng ô giữa dữ liệu hiện tại và dữ liệu đề nghị, như hình dưới.',
        {
          open: list,
          figure: 'doc-diff',
          points: [
            ['Trước, Tiếp', 'Chuyển giữa các đề xuất (phím [ và ]).'],
            ['Người đề xuất', 'Ai gửi, lý do và thời gian.'],
            ['Chỉ hiện trường thay đổi', 'Ẩn các ô giữ nguyên; ô đổi có nhãn "ĐÃ SỬA".'],
            ['Tệp thay thế', 'Có tệp PDF mới thì mở xem để so.'],
            ['Gửi tới đồng chí', 'Người khác đề xuất sửa văn bản đồng chí đã đăng thì hiện ở đầu hộp: Từ chối hoặc Chuyển lên cấp trên.'],
          ],
          note: 'Danh sách trống nghĩa là không còn đề xuất nào chờ.',
        }),
      step('k-prop-diff', [d('diff-table')], 'Đối chiếu dữ liệu',
        'Cột trái là đang lưu, cột phải là đề nghị mới.',
        { open: list, optional: true }),
      step('k-prop-decide', [d('diff-footer')], 'Quyết định',
        '"Từ chối" kèm lý do và gợi ý sửa, hoặc "Phê duyệt & Tiếp nhận". Người chỉ được thẩm định thì gửi lên để Chỉ huy xác nhận.',
        { open: list, optional: true, note: 'Không ai tự duyệt đề xuất của chính mình.' }),
    ) : [],
  );
};

export const vanbanTour = (v: TourViewer): Tour => {
  const { desk: canDesk } = access(v);
  return {
    id: 'vanban',
    name: 'Văn bản số',
    summary: canDesk
      ? 'Chỉ số, biểu đồ, tìm đọc, văn bản đơn vị, đăng tải và duyệt'
      : v.hasUnit ? 'Chỉ số, biểu đồ, tìm đọc và văn bản đơn vị' : 'Chỉ số, biểu đồ và cách tìm đọc văn bản',
    path: ROUTE_PATHS.PORTAL,
    steps: [
      ...commonStore(v),
      ...(v.hasUnit ? myUnit(v) : []),
      ...(canDesk ? desk(v) : []),
    ],
  };
};
