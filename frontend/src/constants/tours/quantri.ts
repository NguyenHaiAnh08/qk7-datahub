/** Quản trị: tổng quan → Văn bản số → Bài giảng số → Thư viện số → Hệ thống & Bảo mật, theo đúng quyền */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { Tour, TourStep, TourViewer } from '../../types/tour';
import { systemSteps } from './quantriHeThong';
import { adminTab, chapter, d, joinVi, openForm, part, step } from './shared';

const SIDEBAR = [{ click: d('adm-menu'), until: d('adm-sidebar'), close: '[aria-label="Đóng danh mục quản trị"]' }];
const NO_SAVE = 'Hướng dẫn chỉ mở cho xem rồi đóng lại, không lưu gì.';
const DATAHUB_ONLY = 'Liên kết mở kho, bài giảng, thư viện chỉ dùng được ở cổng Trung tâm Dữ liệu số.';

/** Ba khung trên Tổng quan có thể đang gập: mở ra trước khi chỉ vào bên trong */
const expand = (name: string, until: string) => ({
  ...adminTab('overview'),
  open: [{ click: `button[title="Mở rộng khung ${name}"]`, until }],
});

const intro = (v: TourViewer): TourStep[] => chapter('Làm quen', { path: ROUTE_PATHS.ADMIN },
  step('q-intro', null, 'Khu Quản trị',
    'Nơi điều chỉnh toàn hệ thống: danh mục, người dùng, quyền, an ninh và sức khoẻ máy chủ. Mục nào hiện là tùy quyền của tài khoản.',
    { note: 'Hướng dẫn chỉ mở và chỉ vào, không sửa, không xóa bất cứ dữ liệu nào.' }),
  step('q-sidebar', [d('adm-sidebar')], 'Danh mục quản trị',
    'Các mục xếp theo nhóm; số cạnh tên nhóm là số mục bên trong.',
    {
      open: SIDEBAR,
      points: [
        ['Tổng quan', 'Ba khung số liệu toàn hệ thống.'],
        ['Văn bản số', 'Phê duyệt, loại văn bản, đọc toàn văn.'],
        ['Bài giảng số', 'Môn học, lớp, giảng đường, khu.'],
        ['Thư viện số', 'Thể loại sách.'],
        ['Hệ thống & Bảo mật', 'Khóa, người dùng, quyền, nhật ký, máy chủ, thùng rác.'],
      ],
    }),
  step('q-sidebar-head', [d('adm-sidebar-head')], 'Thu gọn khi cần chỗ',
    'Nút mũi tên thu danh mục thành cột biểu tượng. Bấm tên nhóm để gập hoặc mở nhóm đó.',
    { open: SIDEBAR }),
  v.has('APPROVAL_VALIDATE') && step('q-badge', [d('adm-nav-approvals')], 'Con số báo việc',
    'Mục có việc đang chờ sẽ hiện con số. Thấy số là vào xử lý.',
    { open: SIDEBAR, optional: true }),
);

const overview = (): TourStep[] => [
  ...chapter('Tổng quan', adminTab('overview'),
    step('q-head', [d('adm-head')], 'Tổng quan hệ thống', 'Ba khung xếp dọc: Văn bản số, Bài giảng số, Thư viện số.'),
    step('q-refresh', [d('adm-refresh'), d('adm-head')], 'Làm mới số liệu', 'Tải lại cả ba khung.'),
  ),
  ...chapter('Khung Văn bản số', expand('Văn bản số', d('adm-docs-chips')),
    step('q-docs', [d('adm-docs')], 'Tổng quan Văn bản số', 'Quân nhân, kho văn bản, dung lượng, nhật ký an ninh và biểu đồ số hoá.'),
    step('q-docs-tools', [d('adm-docs-tools')], 'Mở kho hoặc thu gọn', 'Đi tới kho văn bản, hoặc gập khung này cho gọn.', { note: DATAHUB_ONLY }),
    step('q-docs-chips', [d('adm-docs-chips')], 'Bốn con số vận hành',
      'Hai số có thể bấm để đi thẳng tới mục liên quan.',
      {
        points: [
          ['Quân nhân', 'Số tài khoản; bấm mở Người dùng.'],
          ['Kho số', 'Tổng số văn bản.'],
          ['Dung lượng', 'Tổng dung lượng tệp đang lưu.'],
          ['Nhật ký 24h', 'Số sự kiện một ngày qua; bấm mở Nhật ký.'],
        ],
      }),
    step('q-kpi', [d('sch-kpi')], 'Bốn thẻ chỉ số',
      'Đọc một thẻ: số chính ở giữa, nhãn góc, thanh tỷ lệ và dòng chú thích.',
      {
        figure: 'kpi-card',
        optional: true,
        points: [
          ['Tổng văn bản', 'Cả kho; nhãn "+N mới" là thêm trong 30 ngày.'],
          ['Tiến độ số hoá', 'Đơn vị đã nộp trên tổng đơn vị.'],
          ['Quyền khai thác', 'Tỷ lệ văn bản tài khoản này mở được.'],
          ['Chuẩn hoá', 'Tỷ lệ văn bản đủ đơn vị và thể loại.'],
        ],
      }),
    step('q-ranking', [d('sch-ranking-head'), d('sch-ranking')], 'Bảng thi đua đơn vị',
      'Đơn vị xếp theo số văn bản đã đưa lên; ba ô đầu là ba đơn vị dẫn đầu.', { optional: true }),
    step('q-groups', [d('sch-ranking-groups')], 'Ba nhóm tiến độ',
      'Xanh là đạt chuẩn từ 3 văn bản, vàng là 1 đến 2, đỏ là chưa nộp.', { optional: true }),
    step('q-bullet', [d('sch-ranking-list')], 'Từng đơn vị so với chỉ tiêu',
      'Vạch đứt là chỉ tiêu 3 văn bản; đoạn xanh dương là phần từ cấp Mật trở lên.', { figure: 'bullet', optional: true }),
    step('q-donut', [d('sch-breakdown')], 'Cơ cấu văn bản', 'Vòng tròn theo thể loại hoặc cấp mật; số ở giữa là tổng.', { optional: true }),
    step('q-trend', [d('sch-trend')], 'Xu hướng sáu tháng', 'Số văn bản đưa lên từng tháng; đường đi lên là tăng.', { optional: true }),
    step('q-trend-stats', [d('sch-trend-stats')], 'Ba số đi kèm', 'Tháng cao điểm, trung bình mỗi tháng và số thêm trong 30 ngày.', { optional: true }),
  ),
  ...chapter('Khung Bài giảng số', expand('Bài giảng số', d('adm-lec-status')),
    step('q-lec', [d('adm-lec')], 'Tổng quan Bài giảng số', 'Giảng đường, mức sẵn sàng, quy trình duyệt hai tầng và cơ cấu bài giảng.'),
    step('q-lec-status', [d('adm-lec-status')], 'Dải trạng thái học viện',
      'Nhìn một dòng là biết phòng nào đang dạy và kho bài ra sao.',
      {
        note: DATAHUB_ONLY,
        points: [
          ['Đang lên lớp', 'Số tiết giảng trực tuyến và số học viên.'],
          ['Sẵn sàng', 'Phần trăm bài đã xuất bản.'],
          ['Môn học, Lớp/Phòng', 'Bấm để mở danh mục.'],
          ['Giáo án Mật', 'Bài cấp 3, phải quét vân tay.'],
          ['SCORM', 'Gói bài giảng tương tác.'],
        ],
      }),
    step('q-lec-kpi', [d('lec-kpi')], 'Bốn thẻ bài giảng', 'Mỗi thẻ là một nhóm bài.', {
      optional: true,
      points: [
        ['Tổng số bài', 'Kèm số môn và loại tệp.'],
        ['Sẵn sàng giảng dạy', 'Đã xuất bản.'],
        ['Đang chờ duyệt', 'Chờ Khoa và chờ Ban Giám hiệu.'],
        ['Bản nháp, cần sửa', 'Còn dở hoặc bị trả lại.'],
      ],
    }),
    step('q-lec-flow', [d('lec-flow')], 'Luồng duyệt hai tầng', 'Số bài nằm ở từng chặng, từ nháp đến xuất bản.', { figure: 'approval-flow', optional: true }),
    step('q-lec-donut', [d('lec-donut')], 'Cơ cấu bài giảng', 'Đổi góc nhìn theo trạng thái, định dạng hoặc độ mật.', { optional: true }),
    step('q-lec-subjects', [d('lec-subjects-chart')], 'Theo môn học', 'Mỗi môn hai cột: bài đã soạn và bài đã xuất bản.', { optional: true }),
  ),
  ...chapter('Khung Thư viện số', expand('Thư viện số', 'button[title="Thu gọn khung Thư viện số"]'),
    step('q-lib', [d('adm-lib')], 'Tổng quan Thư viện số', 'Kho sách, lượt đọc, độc giả, chất lượng biên mục và bảng nổi bật.'),
    step('q-lib-tools', [d('adm-lib-tools')], 'Công cụ khung thư viện', 'Mở thư viện, làm mới hoặc gập khung.', { optional: true, note: DATAHUB_ONLY }),
    step('q-lib-stock', [`${d('adm-lib')} [title="Mở toàn bộ Thư viện số"]`], 'Kho tài liệu thư viện', 'Tổng số sách, số mới trong 30 ngày và dung lượng.', { optional: true }),
    step('q-lib-views', [`${d('adm-lib')} [title^="Bấm để mở báo cáo"]`, `${d('adm-lib')} [title^="Cuộn xuống"]`], 'Lượt mở đọc',
      'Tổng lượt đọc trực tuyến và độ phủ: bao nhiêu phần trăm đầu sách đã có người mở.', { optional: true }),
    step('q-lib-readers', [`${d('adm-lib')} [title^="Bấm để xem bảng chi tiết"]`, `${d('adm-lib')} [title^="Tỷ lệ quân nhân"]`, `${d('adm-lib')} [title^="Bấm để mở Tủ sách"]`], 'Độc giả khai thác',
      'Số người đang đọc trên tổng quân nhân, hoạt động 7 ngày và tiến trình trung bình.', { optional: true }),
    step('q-lib-quality', [`${d('adm-lib')} [title^="Tỷ lệ tài liệu đã điền"]`], 'Chất lượng biên mục',
      'Phần trăm sách đã ghi đủ tác giả, đơn vị quản lý và năm xuất bản.', { optional: true }),
    step('q-lib-donut', [`${d('adm-lib')} section[aria-label="Cơ cấu thư viện theo thể loại"]`], 'Cơ cấu theo thể loại',
      'Mỗi lát là một thể loại; rê chuột để xem số cuốn và phần trăm.', { optional: true }),
    step('q-lib-rank', [`${d('adm-lib')} section[aria-label="Bảng xếp hạng tài liệu nổi bật"]`], 'Tài liệu nổi bật',
      'Năm cuốn đứng đầu; đổi giữa "Đọc nhiều nhất" và "Yêu thích nhất".', { optional: true }),
    step('q-lib-report', ['[aria-labelledby="lib-analytics-title"] > div', `${d('adm-lib')} [title^="Bấm để mở báo cáo"]`], 'Báo cáo đánh giá khai thác',
      'Bấm thẻ lượt đọc hoặc độc giả để mở báo cáo chi tiết.',
      {
        open: [{
          click: `${d('adm-lib')} button[title^="Bấm để mở báo cáo"]`,
          until: '[aria-label="Đóng bảng phân tích"]',
          close: '[aria-label="Đóng bảng phân tích"]',
        }],
        optional: true,
        points: [
          ['Đánh giá kho sách', 'Độ phủ theo thể loại, sách chưa ai mở, xu hướng 7 ngày.'],
          ['Chi tiết độc giả', 'Từng quân nhân đã mở, đọc xong, số trang, lần gần nhất.'],
        ],
      }),
  ),
];

const documentSteps = (v: TourViewer): TourStep[] => part('Văn bản số',
  v.has('APPROVAL_VALIDATE') ? chapter('Phê duyệt yêu cầu', adminTab('approvals'),
    step('ap-head', [d('adm-ap-head'), d('adm-ap-root')], 'Hàng chờ phê duyệt',
      'Mọi việc cần người có thẩm quyền đồng ý trước khi hệ thống thực hiện. Nút "Làm mới danh sách" lấy yêu cầu mới.'),
    step('ap-list', [d('adm-ap-list'), d('adm-ap-root')], 'Danh sách yêu cầu',
      'Mỗi thẻ là một yêu cầu, ghi rõ loại.',
      {
        points: [
          ['Mã PIN', 'Cấp lần đầu hoặc xin cấp lại.'],
          ['Đề xuất sửa văn bản', 'Đối chiếu bản cũ và bản đề xuất.'],
          ['Xin xoá, quản trị', 'Thao tác bị khóa bảo vệ nên phải duyệt.'],
        ],
      }),
    step('ap-card', [d('adm-ap-card')], 'Đọc một yêu cầu', 'Người gửi, lý do, quyền đang bị khóa và thời điểm gửi.', { optional: true }),
    step('ap-review', [d('adm-ap-review')], 'Kiểm duyệt',
      'Mở xem chi tiết rồi mới duyệt hoặc từ chối; đề xuất sửa văn bản có bảng đối chiếu từng ô.',
      { optional: true, note: 'Hướng dẫn chỉ vào nút, không duyệt thay.' }),
  ) : [],
  v.has('DOCTYPE_VIEW') ? chapter('Loại văn bản', adminTab('doctypes'),
    step('dt-head', [d('adm-dt-head')], 'Danh mục thể loại văn bản', 'Quyết định, kế hoạch, báo cáo, công văn… dùng khi đăng và lọc văn bản.'),
    step('dt-actions', [d('adm-dt-actions')], 'Đồng bộ và thêm mới', 'Tải lại danh mục hoặc thêm loại văn bản.'),
    step('dt-form', [d('adm-generic-form'), d('adm-dt-actions')], 'Biểu mẫu thêm loại văn bản',
      'Ba ô cần điền.',
      {
        open: openForm('adm-dt-actions', 'Thêm loại văn bản', 'adm-generic-form', 'adm-generic-close'),
        optional: true,
        note: NO_SAVE,
        points: [
          ['Mã', 'Viết hoa, tối đa 20 ký tự; lưu rồi không đổi được.'],
          ['Tên', 'Tối đa 120 ký tự.'],
          ['Mô tả', 'Phạm vi áp dụng, tối đa 300 ký tự.'],
        ],
      }),
    step('dt-filters', [d('adm-dt-filters')], 'Tìm, lọc, sắp xếp', 'Theo mã, tên, mô tả; lọc Tất cả, Có mô tả, Chưa mô tả.'),
    step('dt-table', [d('adm-dt-table')], 'Bảng thể loại', 'Sửa, xóa từng dòng; dòng thiếu mô tả có nút "+ Bổ sung". Mỗi trang 30 dòng.'),
  ) : [],
  v.has('AI_SYNC') ? chapter('Tiến độ đọc văn bản', adminTab('ocr-progress'),
    step('oc-head', [d('adm-ocr-head')], 'Máy đọc toàn văn',
      'Đọc từng trang tài liệu quét để Trợ lý AI tìm được và trả lời đúng.', { figure: 'doc-pipeline' }),
    step('oc-actions', [d('adm-ocr-actions')], 'Các nút điều hành',
      'Áp dụng cho cả hàng đợi.',
      {
        points: [
          ['Kiểm tra lại tất cả', 'Cho máy soát lại các bản đã đọc.'],
          ['Hủy đang chờ', 'Bỏ các việc chưa bắt đầu.'],
          ['Đồng bộ kho AI', 'Đưa bản đã đọc đủ sang Trợ lý AI.'],
          v.isAdmin && ['Cài đặt OCR', 'Chỉnh cách máy đọc.'],
          ['Làm mới', 'Màn hình cũng tự cập nhật mỗi 15 giây.'],
        ],
      }),
    step('oc-module', ['[aria-label="Chọn phân hệ"]'], 'Xem theo phân hệ',
      'Cả hai, riêng Văn bản số hoặc riêng sách Thư viện số. Số trong ngoặc là số tài liệu; các con số bên dưới đổi theo.',
      { optional: true }),
    step('oc-summary', [d('adm-ocr-summary')], 'Tỷ lệ hoàn thành', 'Vòng phần trăm cho biết đã đọc xong bao nhiêu trên tổng.', { optional: true }),
    step('oc-donut', [d('adm-ocr-donut')], 'Cơ cấu trạng thái', 'Phần đã xong, đang đọc, đang chờ và lỗi.', { optional: true }),
    step('oc-kpis', [d('adm-ocr-kpis')], 'Các con số hàng đợi',
      'Đọc từ trái sang phải.',
      {
        points: [
          ['Tổng, Đã xong', 'Số tài liệu và số đã đọc đủ.'],
          ['Đang đọc, Đang chờ', 'Máy đang xử lý và xếp hàng.'],
          ['Lỗi, Chưa xếp hàng', 'Cần cho đọc lại hoặc đưa vào hàng.'],
          ['Cần quản trị', 'Máy không tự giải quyết được.'],
        ],
      }),
    step('oc-filters', [d('adm-ocr-filters')], 'Lọc và tìm', 'Lọc danh sách theo trạng thái đọc hoặc tìm theo từ khóa.'),
    step('oc-list', [d('adm-ocr-list')], 'Danh sách tài liệu',
      'Mỗi dòng: tên, trạng thái, số trang đã đọc, số lượt và cờ đỏ, thời gian, đã sang kho AI chưa.'),
    step('oc-row', [d('adm-ocr-row-actions')], 'Thao tác trên một tài liệu',
      'Nút hiện theo trạng thái.',
      {
        optional: true,
        points: [
          ['So sánh', 'Đặt chữ đọc được cạnh trang gốc.'],
          ['Đọc, Kiểm tra lại', 'Chạy lại cho tài liệu này.'],
          ['Hủy, Đọc lại', 'Đọc lại từ đầu sẽ hỏi xác nhận.'],
        ],
      }),
  ) : [],
);

/** Ba danh mục bài giảng dùng chung một kiểu màn hình */
const catalog = (
  tab: string,
  id: string,
  name: string,
  about: string,
  fields: [string, string][],
  columns: string,
) => chapter(name, adminTab(tab),
  step(`${id}-head`, [d('adm-cat-head')], `Quản lý ${name.toLowerCase()}`, about),
  step(`${id}-actions`, [d('adm-cat-actions')], 'Làm mới và thêm mới', 'Tải lại danh mục hoặc mở biểu mẫu thêm.'),
  step(`${id}-form`, [d('adm-cat-form'), d('adm-cat-actions')], `Biểu mẫu thêm ${name.toLowerCase()}`,
    'Điền các ô rồi bấm "Lưu lại".',
    { open: openForm('adm-cat-actions', 'Thêm mới', 'adm-cat-form', 'adm-cat-close'), points: fields, note: NO_SAVE, optional: true }),
  step(`${id}-filters`, [d('adm-cat-filters')], 'Tìm và lọc', 'Theo mã, tên, đơn vị; lọc Tất cả, Đang dùng, Đã ẩn.'),
  step(`${id}-table`, [d('adm-cat-table')], 'Bảng danh mục', columns),
  step(`${id}-row`, [d('adm-cat-row-actions')], 'Sửa hoặc xóa',
    'Bản ghi đang được dùng thì chỉ ẩn khỏi danh mục, chưa dùng thì xóa hẳn.', { optional: true }),
  step(`${id}-paging`, [d('adm-cat-paging')], 'Chuyển trang', 'Xem tiếp các bản ghi.', { optional: true }),
);

const lectureSteps = (v: TourViewer): TourStep[] => part('Bài giảng số',
  v.has('SUBJECT_VIEW') ? catalog('lec-subjects', 'su', 'Môn học',
    'Danh mục môn và học phần huấn luyện; bài giảng phải thuộc một môn.',
    [
      ['Mã môn, mã số', 'Định danh môn học.'],
      ['Tên, đơn vị', 'Tên môn và Khoa phụ trách.'],
      ['Cấp bảo mật', 'Công khai, Nội bộ hoặc Mật.'],
    ],
    'Mã, tên, đơn vị, cấp bảo mật và trạng thái.') : [],
  v.has('CLASS_VIEW') ? catalog('lec-classes', 'cl', 'Lớp học',
    'Lớp học viên, đại đội, trung đội cùng quân số.',
    [
      ['Mã, tên lớp', 'Định danh lớp.'],
      ['Đơn vị quản lý', 'Đơn vị phụ trách lớp.'],
      ['Khóa, sĩ số', 'Khóa đào tạo và quân số cố định.'],
    ],
    'Mã, tên, đơn vị, khóa, sĩ số và trạng thái.') : [],
  v.has('CLASSROOM_VIEW') ? catalog('lec-classrooms', 'rm', 'Giảng đường',
    'Giảng đường, phòng máy, phòng hội thảo. Đây là các ô trên sơ đồ ở trang Giám sát.',
    [
      ['Mã, tên phòng', 'Định danh phòng.'],
      ['Khu, tòa nhà', 'Phòng nằm ở đâu; khu là ô bắt buộc.'],
      ['Loại phòng', 'Giảng đường, phòng máy, hội thảo.'],
      ['Sức chứa', 'Số chỗ ngồi.'],
    ],
    'Mã, tên, tòa nhà, loại, sức chứa và trạng thái. Lọc thêm theo loại phòng.') : [],
  v.has('CLASSROOM_VIEW') ? chapter('Khu giảng đường', adminTab('lec-buildings'),
    step('bd-note', [d('adm-bld-note'), d('adm-bld-actions')], 'Khu giảng đường', 'Mỗi khu gom nhiều phòng. Khu còn phòng thì không xóa được.'),
    step('bd-actions', [d('adm-bld-actions')], 'Kiểu xem, làm mới, thêm khu', 'Đổi giữa dạng thẻ và dạng bảng; nút "Thêm khu mới".'),
    v.has('CLASSROOM_MANAGE') && step('bd-form', [d('adm-bld-form'), d('adm-bld-actions')], 'Biểu mẫu thêm khu',
      'Bốn ô cần điền.',
      {
        open: openForm('adm-bld-actions', 'Thêm khu', 'adm-bld-form', 'adm-bld-close'),
        optional: true,
        note: NO_SAVE,
        points: [
          ['Mã khu', 'Tối đa 20 ký tự, không sửa được sau khi tạo.'],
          ['Tên khu', 'Tối đa 100 ký tự.'],
          ['Thứ tự', 'Vị trí hiển thị.'],
          ['Trạng thái', 'Đang dùng hoặc đã tắt.'],
        ],
      }),
    step('bd-tools', [d('adm-bld-tools')], 'Tìm và lọc khu', 'Theo tên, mã; Tất cả, Đang dùng, Đã tắt.'),
    step('bd-list', [d('adm-bld-list')], 'Danh sách khu', 'Số phòng mỗi khu, nút sửa và xóa.'),
  ) : [],
);

const librarySteps = (v: TourViewer): TourStep[] => (v.has('LIB_CATEGORY_MANAGE')
  ? part('Thư viện số', chapter('Thể loại', adminTab('lib-categories'),
    step('lc-head', [d('adm-lcat-head')], 'Danh mục thể loại thư viện', 'Giáo trình, sách chuyên khảo, tài liệu tham khảo… để xếp kệ và lọc.'),
    step('lc-actions', [d('adm-lcat-actions')], 'Đồng bộ và thêm thể loại', 'Tải lại danh mục hoặc thêm mới.'),
    step('lc-form', [d('adm-lcat-form'), d('adm-lcat-actions')], 'Biểu mẫu thêm thể loại', 'Đặt tên, mô tả và thứ tự hiển thị.',
      { open: openForm('adm-lcat-actions', 'Thêm thể loại', 'adm-lcat-form', 'adm-lcat-close'), note: NO_SAVE, optional: true }),
    step('lc-filters', [d('adm-lcat-filters')], 'Tìm, lọc, sắp xếp', 'Theo tên; lọc Tất cả, Đang dùng, Ngừng dùng.'),
    step('lc-table', [d('adm-lcat-table')], 'Bảng thể loại',
      'Thứ tự, tên, mô tả, số tài liệu, trạng thái, sửa và xóa. Chỉ xóa được thể loại không còn sách.',
      { note: DATAHUB_ONLY }),
  ))
  : []);

export const quantriTour = (v: TourViewer): Tour => {
  const seen = v.has('SYSTEM_STATS_VIEW');
  return {
    id: 'quantri',
    name: 'Quản trị',
    summary: `${joinVi([seen && 'Tổng quan', 'danh mục ba phân hệ', 'người dùng', 'quyền', 'an ninh', 'sức khoẻ máy chủ'])}`,
    path: ROUTE_PATHS.ADMIN,
    steps: [
      ...part('Làm quen và Tổng quan', intro(v), seen ? overview() : []),
      ...documentSteps(v),
      ...lectureSteps(v),
      ...librarySteps(v),
      ...systemSteps(v),
      ...chapter('Kết thúc', { path: ROUTE_PATHS.ADMIN, part: 'Hệ thống & Bảo mật' },
        step('q-done', null, 'Đồng chí đã đi hết khu Quản trị',
          'Muốn xem lại bất cứ lúc nào: mở Tài khoản ở góc phải, chọn "Hướng dẫn sử dụng", rồi chọn phần cần xem.'),
      ),
    ],
  };
};
