/** Quản trị, phần Hệ thống & Bảo mật: mỗi mục một chương, chỉ dẫn những mục tài khoản này mở được */
import type { TourStep, TourViewer } from '../../types/tour';
import { adminTab, chapter, d, openForm, part, step } from './shared';

const NO_SAVE = 'Hướng dẫn chỉ mở cho xem rồi đóng lại, không lưu gì.';

const lockChapter = () => chapter('Khóa bảo vệ', adminTab('protection_config'),
  step('pp-head', [d('adm-pp-head')], 'Khóa bảo vệ hai tầng',
    'Đã khóa một quyền thì người không phải Quản trị viên muốn làm việc đó phải gửi yêu cầu chờ duyệt. Đây là chốt chặn cho các thao tác dễ gây hậu quả.',
    { points: [['Đồng bộ', 'Tải lại trạng thái khóa mới nhất.']] }),
  step('pp-stats', [d('adm-pp-stats')], 'Bốn con số về mức phòng thủ',
    'Nhìn nhanh xem hệ thống đang khóa chặt đến đâu.',
    {
      points: [
        ['Tổng số quyền', 'Mọi thao tác có trong hệ thống.'],
        ['Đang khóa', 'Phải duyệt hai tầng mới làm được.'],
        ['Mở tự do', 'Ai có quyền là làm ngay.'],
        ['Mức độ phòng thủ', 'Phần trăm quyền đang khóa; từ 80% báo an toàn tối đa.'],
      ],
    }),
  step('pp-toolbar', [d('adm-pp-toolbar')], 'Tìm và lọc quyền',
    'Tìm theo mã, mô tả hoặc phân hệ; lọc Tất cả, Đang khóa, Chưa khóa.'),
  step('pp-modules', [d('adm-pp-modules')], 'Chọn phân hệ',
    'Mỗi viên là một phân hệ. Nút "Phân hệ tiếp theo" chuyển nhanh sang phân hệ kế bên.', { optional: true }),
  step('pp-group', [d('adm-pp-group')], 'Một nhóm quyền',
    'Đầu khung ghi tên nhóm và số quyền đã khóa, ví dụ "3/8 đã khóa". Bấm đầu khung để gập hoặc mở.', { optional: true }),
  step('pp-group-actions', [d('adm-pp-group-actions')], 'Khóa hoặc mở cả nhóm',
    'Hai nút áp dụng một lượt cho mọi quyền trong nhóm. Dùng cẩn thận vì ảnh hưởng nhiều người.', { optional: true }),
  step('pp-toggle', [d('adm-pp-toggle')], 'Công tắc từng quyền',
    'Đỏ là đang khóa, xanh là tự do. Gạt là có hiệu lực ngay.',
    { optional: true, note: 'Hướng dẫn chỉ vào công tắc, không gạt.' }),
);

const userChapter = () => chapter('Người dùng', adminTab('users'),
  step('us-head', [d('adm-users-head')], 'Danh sách quân nhân',
    'Toàn bộ tài khoản hệ thống: cấp bậc, chức vụ, đơn vị, vai trò, cấp mật và trạng thái.'),
  step('us-tools', [d('adm-users-tools')], 'Tìm, lọc, thêm mới',
    'Ba việc làm ngay trên thanh công cụ.',
    {
      points: [
        ['Ô tìm', 'Theo mã, họ tên hoặc đơn vị.'],
        ['Chờ cấp PIN', 'Chỉ giữ người đang xin mã PIN.'],
        ['Thêm người dùng', 'Mở biểu mẫu tạo tài khoản.'],
      ],
    }),
  step('us-form', [d('adm-user-form')], 'Biểu mẫu thêm quân nhân',
    'Điền đủ rồi bấm "Lưu thông tin". Mã quân nhân do hệ thống tự cấp.',
    {
      open: openForm('adm-users-tools', 'Thêm người dùng', 'adm-user-form', 'adm-user-close'),
      points: [
        ['Đăng nhập', 'Tên đăng nhập và mật khẩu (có nút xem, sao chép).'],
        ['Nhân sự', 'Họ tên, cấp bậc, chức vụ, đơn vị công tác.'],
        ['Độ bảo mật', 'Cấp tài liệu cao nhất được xem, từ 1 đến 5.'],
        ['Vai trò', 'Chọn một hoặc nhiều, quyết định được làm gì.'],
      ],
      note: NO_SAVE,
    }),
  step('us-table', [d('adm-users-table')], 'Đọc bảng người dùng',
    'Mỗi dòng một quân nhân.',
    {
      points: [
        ['Bảo mật', 'Cấp tài liệu tối đa được xem.'],
        ['Quyền', 'Số quyền đang có; bấm để xem chi tiết.'],
        ['Trạng thái', 'Tài khoản bị khóa do sai mật khẩu nhiều lần có nút "Mở".'],
      ],
    }),
  step('us-actions', [d('adm-user-actions')], 'Các nút trên mỗi dòng',
    'Thao tác với từng tài khoản, nút nào hiện tùy quyền của đồng chí.',
    {
      optional: true,
      points: [
        ['Vân tay', 'Đăng ký hoặc cập nhật trên đầu đọc ZK9500.'],
        ['Mã PIN', 'Dành cho tài khoản cấp 4 trở lên.'],
        ['Gán quyền', 'Cấp thêm quyền riêng ngoài vai trò.'],
        ['Sửa, đổi mật khẩu', 'Cập nhật hồ sơ và tài khoản đăng nhập.'],
        ['Xóa', 'Không phải Quản trị viên thì thành yêu cầu chờ duyệt.'],
      ],
    }),
  step('us-paging', [d('adm-users-paging')], 'Chuyển trang', 'Xem tiếp các quân nhân còn lại.', { optional: true }),
);

const roleChapter = () => chapter('Vai trò', adminTab('roles'),
  step('ro-head', [d('adm-roles-head')], 'Vai trò và phân quyền',
    'Vai trò là một gói quyền. Gán vai trò cho người là người đó có đủ quyền trong gói.'),
  step('ro-actions', [d('adm-roles-actions')], 'Gán và thêm vai trò',
    'Hai nút chính của mục này.',
    { points: [['Gán vai trò', 'Đưa một vai trò cho một quân nhân.'], ['Thêm vai trò', 'Tạo gói quyền mới.']] }),
  step('ro-search', [d('adm-roles-search')], 'Tìm vai trò', 'Theo mã hoặc tên vai trò.'),
  step('ro-table', [d('adm-roles-table')], 'Danh sách vai trò',
    'Mỗi dòng có nút phân quyền chi tiết, sửa và xóa.',
    { note: 'Quản trị viên (ROL-01) luôn có toàn quyền nên không chỉnh quyền được.' }),
);

const permissionChapter = () => chapter('Quyền', adminTab('permissions'),
  step('pe-head', [d('adm-perm-head')], 'Danh sách quyền hạn', 'Từng thao tác nhỏ nhất mà hệ thống kiểm soát, ví dụ xem, tải, đăng tài liệu.'),
  step('pe-actions', [d('adm-perm-actions')], 'Làm mới và thêm quyền', 'Tải lại danh sách hoặc khai báo quyền mới.'),
  step('pe-search', [d('adm-perm-search')], 'Tìm quyền', 'Theo mã quyền, tên quyền hoặc mô tả.'),
  step('pe-groups', [d('adm-perm-groups')], 'Lọc theo nhóm', 'Bấm một nhóm để chỉ xem quyền của phân hệ đó.'),
  step('pe-table', [d('adm-perm-table')], 'Bảng quyền', 'Sửa hoặc xóa từng quyền; kéo thả để đổi thứ tự hiển thị.'),
);

const unitChapter = () => chapter('Đơn vị', adminTab('units'),
  step('un-head', [d('adm-unit-head')], 'Danh mục đơn vị', 'Cây tổ chức của toàn hệ thống. Nút "Thêm đơn vị mới" ở góc này.'),
  step('un-pills', [d('adm-unit-pills')], 'Lọc theo khối',
    'Toàn hệ thống, Trung ương và Bộ, Quân khu, Trường Quân sự và trực thuộc. Đơn vị mất đơn vị cha sẽ có cảnh báo.'),
  step('un-tools', [d('adm-unit-tools')], 'Tìm và điều khiển cây',
    'Tìm theo tên hoặc mã, chọn cấp đơn vị, mở rộng hoặc thu gọn cả cây.'),
  step('un-table', [d('adm-unit-table')], 'Cây đơn vị', 'Đơn vị con thụt vào dưới đơn vị cha.'),
  step('un-actions', [d('adm-unit-actions')], 'Thao tác trên một đơn vị',
    'Thêm đơn vị con, sửa hoặc xóa. Đơn vị còn đơn vị con thì không xóa được.', { optional: true }),
);

const levelChapter = () => chapter('Mức bảo mật', adminTab('levels'),
  step('lv-head', [d('adm-lv-head')], 'Năm cấp độ mật', 'Công khai, Nội bộ, Mật, Tối Mật, Tuyệt Mật. Mọi tài liệu và tài khoản đều gắn một cấp.', { figure: 'clearance' }),
  step('lv-actions', [d('adm-lv-actions')], 'Đồng bộ và thêm cấp', 'Tải lại danh mục hoặc khai báo cấp mới.'),
  step('lv-table', [d('adm-lv-table')], 'Quy chuẩn từng cấp',
    'Cột quy chuẩn ghi yêu cầu khi khai thác; từ cấp 3 bắt buộc quét vân tay trên ZK9500.'),
);

const rankChapter = () => chapter('Cấp bậc', adminTab('ranks'),
  step('rk-head', [d('adm-rank-head')], 'Cấp bậc quân hàm', 'Danh mục dùng khi khai báo người dùng và đóng dấu chìm.'),
  step('rk-actions', [d('adm-rank-actions')], 'Đồng bộ và thêm mới', 'Tải lại hoặc thêm một cấp bậc.'),
  step('rk-form', [d('adm-generic-form')], 'Biểu mẫu thêm cấp bậc',
    'Mã do hệ thống cấp, đồng chí ghi tên cấp bậc và thứ tự.',
    { open: openForm('adm-rank-actions', 'Thêm', 'adm-generic-form', 'adm-generic-close'), note: NO_SAVE, optional: true }),
  step('rk-filters', [d('adm-rank-filters')], 'Tìm và lọc', 'Theo mã hoặc tên; lọc Tất cả, Đang dùng, Đã ẩn.'),
  step('rk-table', [d('adm-rank-table')], 'Danh sách cấp bậc', 'Theo thứ tự quân hàm; mỗi dòng có nút sửa và xóa.'),
);

const positionChapter = () => chapter('Chức vụ', adminTab('positions'),
  step('po-head', [d('adm-pos-head')], 'Chức vụ công tác', 'Danh mục chức vụ gắn vào hồ sơ quân nhân.'),
  step('po-actions', [d('adm-pos-actions')], 'Đồng bộ và thêm mới', 'Tải lại hoặc thêm một chức vụ.'),
  step('po-filters', [d('adm-pos-filters')], 'Tìm và lọc', 'Theo mã hoặc tên; lọc Tất cả, Đang dùng, Đã ẩn.'),
  step('po-table', [d('adm-pos-table')], 'Danh sách chức vụ', 'Mỗi dòng có thứ tự hiển thị, nút sửa và xóa.'),
);

const logChapter = () => chapter('Nhật ký', adminTab('logs'),
  step('lg-head', [d('adm-log-head')], 'Nhật ký hoạt động và kiểm toán an ninh',
    'Ghi lại ai làm gì, lúc nào, từ máy nào. Không sửa, không xóa được.'),
  step('lg-actions', [d('adm-log-actions')], 'Tự cập nhật và xuất báo cáo',
    'Bộ điều khiển bên phải tiêu đề.',
    {
      points: [
        ['Trực tuyến', 'Bấm để tạm dừng hoặc chạy tiếp.'],
        ['10s, 30s, Tắt', 'Chu kỳ tự làm mới.'],
        ['Xuất Excel', 'Báo cáo theo đúng bộ lọc đang chọn.'],
      ],
    }),
  step('lg-kpi', [d('adm-log-kpi')], 'Bốn thẻ tổng kết',
    'Bấm vào thẻ là lọc bảng theo nhóm đó, bấm lần nữa để bỏ.',
    {
      points: [
        ['Tổng hoạt động', 'Số sự kiện trong phạm vi đang chọn.'],
        ['Cảnh báo an ninh', 'Đăng nhập lỗi, thao tác thất bại.'],
        ['Biến động phân quyền', 'Thay đổi tài khoản, vai trò, quyền.'],
        ['Khai thác văn bản', 'Lượt xem và tải.'],
      ],
    }),
  step('lg-toolbar', [d('adm-log-toolbar')], 'Thu hẹp nhật ký',
    'Chọn thời gian, loại hành động và từ khóa.',
    {
      points: [
        ['Tháng hiện tại', 'Làm sạch vào ngày 01, bản cũ sang kho lưu trữ.'],
        ['Lưu trữ, Tất cả', 'Xem các tháng trước.'],
        ['Tất cả hành động', 'Đăng nhập, xem, tải, chụp màn hình, vân tay…'],
      ],
    }),
  step('lg-severity', [d('adm-log-severity')], 'Lọc theo mức độ', 'Tất cả, Cảnh báo, Thay đổi hệ thống, Truy cập, kèm số lượng.'),
  step('lg-table', [d('adm-log-table')], 'Bảng sự kiện',
    'Thời gian, quân nhân, hành động, đối tượng, địa chỉ máy và ghi chú. Dòng nguy cơ được tô đỏ.',
    { points: [['Bấm một dòng', 'Mở hồ sơ chi tiết của sự kiện.']] }),
  step('lg-detail', [d('adm-log-detail')], 'Hồ sơ chi tiết một sự kiện',
    'Đủ thời gian, người làm, địa chỉ máy, đối tượng bị tác động và ghi chú.',
    {
      open: [{ click: `${d('adm-log-table')} button[title="Xem chi tiết sự kiện"]`, until: d('adm-log-detail'), close: d('adm-log-close') }],
      optional: true,
      points: [['Sao chép JSON', 'Lấy dữ liệu gốc để gửi bộ phận kỹ thuật.']],
    }),
  step('lg-footer', [d('adm-log-footer')], 'Số dòng và chuyển trang', 'Chọn 10, 20, 50 hoặc 100 dòng một trang.'),
);

const healthChapter = (v: TourViewer) => {
  const tabs = `${d('adm-hl-detail')} [role="tab"]`;
  const openTab = (label: string) => [{ click: `${tabs} >> ${label}`, until: `${tabs}[aria-selected="true"] >> ${label}` }];
  return chapter('Sức khoẻ hệ thống', adminTab('health'),
    step('hl-head', [d('adm-hl-head')], 'Sức khoẻ hệ thống', 'Máy chủ và các dịch vụ đang chạy ra sao, kèm giờ cập nhật và nút "Làm mới".'),
    step('hl-banner', [d('adm-hl-banner')], 'Kết luận nhanh',
      'Một dòng kết luận: Hệ thống bình thường, Cần chú ý hoặc Có sự cố, kèm danh sách việc cần xử lý.', { optional: true }),
    step('hl-gauges', [d('adm-hl-gauges')], 'Đồng hồ tài nguyên',
      'Vàng là sắp đầy, đỏ là phải xử lý ngay.',
      {
        optional: true,
        points: [
          ['CPU, RAM, ổ đĩa', 'Phần trăm đang dùng của máy chủ.'],
          ['Câu chat đang xử lý', 'Số câu hỏi Trợ lý AI đang trả lời.'],
          ['Tài liệu chờ đọc chữ', 'Hàng đợi đọc toàn văn.'],
        ],
      }),
    step('hl-trend', [d('adm-hl-trend')], 'Đường CPU và RAM', 'Diễn biến vài phút gần nhất để biết máy đang nặng thêm hay nhẹ đi.', { optional: true }),
    step('hl-detail', [d('adm-hl-detail')], 'Từng thành phần',
      'Mỗi dịch vụ: đang chạy hay không phản hồi, thời gian đáp ứng, RAM và CPU. Có card đồ họa thì hiện thêm GPU.',
      { optional: true }),
    step('hl-services', [d('adm-hl-detail')], 'Tình trạng dịch vụ',
      'Bộ giám sát cho biết dịch vụ nào đã dừng và đã tự khởi động lại mấy lần trên 5.',
      {
        open: openTab('Tình trạng dịch vụ'),
        optional: true,
        points: [v.isAdmin && ['Thử lại', 'Yêu cầu khởi động lại dịch vụ đã bỏ cuộc (Quản trị viên).']],
      }),
    step('hl-history', [d('adm-hl-detail')], 'Lịch sử sự cố', 'Các lần dịch vụ dừng và được khôi phục.',
      { open: openTab('Lịch sử'), optional: true }),
  );
};

const sessionChapter = () => chapter('Phiên online', adminTab('sessions'),
  step('se-head', [d('adm-ses-head')], 'Ai đang đăng nhập', 'Mỗi phiên đang mở trên hệ thống; mỗi tài khoản chỉ một phiên.'),
  step('se-tools', [d('adm-ses-tools')], 'Tự cập nhật', 'Bật tắt cập nhật trực tiếp hoặc làm mới ngay.'),
  step('se-table', [d('adm-ses-table')], 'Bảng phiên',
    'Địa chỉ máy, thiết bị, giờ đăng nhập, lần hoạt động cuối và thời gian để trống.'),
  step('se-kill', [d('adm-ses-kill')], 'Ngắt một phiên',
    'Buộc người đó đăng xuất. Dùng khi phát hiện đăng nhập lạ.', { optional: true, note: 'Phiên của chính đồng chí được bảo vệ.' }),
  step('se-killall', [d('adm-ses-killall')], 'Ngắt toàn bộ', 'Đăng xuất mọi người cùng lúc, chỉ dùng khi khẩn cấp.', { optional: true }),
);

const trashChapter = (v: TourViewer) => {
  const tabs = '[aria-label="Phân mục thùng rác và đối soát"] [role="tab"]';
  return chapter('Thùng rác', adminTab('trash'),
    step('tr-head', [d('adm-tr-head'), '[aria-label="Phân mục thùng rác và đối soát"]'], 'Thùng rác',
      'Nơi giữ thứ đã xóa trước khi xóa hẳn, để còn khôi phục được.',
      {
        union: true,
        points: [
          ['Tài liệu', 'Văn bản đã xóa.'],
          v.isAdmin && ['Bài giảng', 'Bài giảng đã xóa.'],
          v.isAdmin && ['Tài liệu trùng', 'Đối soát các tệp bị đăng hai lần.'],
        ],
      }),
    step('tr-actions', [d('adm-tr-actions')], 'Làm mới, khôi phục, dọn rỗng',
      'Thao tác cho cả thùng rác.',
      {
        points: [
          v.has('DOC_RESTORE') && ['Khôi phục tất cả', 'Đưa mọi thứ về lại kho.'],
          v.has('DOC_PURGE') && ['Dọn rỗng', 'Xóa hẳn, không lấy lại được.'],
          !v.isAdmin && ['Cần duyệt', 'Không phải Quản trị viên thì thành yêu cầu chờ duyệt.'],
        ],
      }),
    step('tr-filters', [d('adm-tr-filters')], 'Tìm, lọc, sắp xếp', 'Theo từ khóa, cấp mật và thứ tự thời gian.'),
    step('tr-table', [d('adm-tr-table')], 'Danh sách đã xóa',
      'Chọn nhiều dòng thì hiện thanh thao tác hàng loạt.'),
    step('tr-row', [d('adm-tr-row-actions')], 'Một mục đã xóa', 'Khôi phục về kho hoặc xóa vĩnh viễn.', { optional: true }),
    step('tr-paging', [d('adm-tr-paging')], 'Chuyển trang', 'Mỗi trang 30 mục.', { optional: true }),
    v.isAdmin && step('tr-lecture', [d('adm-tr-lecture-head'), d('adm-tr-lecture-search')], 'Thùng rác bài giảng',
      'Bài giảng đã xóa nằm ở thẻ này. Tìm theo mã, tên bài, giảng viên hoặc khoa.',
      {
        union: true,
        open: [{ click: `${tabs} >> Bài giảng`, until: `${tabs}[aria-selected="true"] >> Bài giảng`, close: `${tabs} >> Tài liệu` }],
        points: [
          ['Làm mới', 'Tải lại danh sách.'],
          ['Khôi phục', 'Bài trở về Bản nháp để giảng viên sửa tiếp.'],
          ['Xóa vĩnh viễn', 'Xóa cả gói học liệu trên máy chủ, không lấy lại được.'],
        ],
      }),
    v.isAdmin && step('tr-dup', [d('adm-tr-dup')], 'Đối soát tài liệu trùng',
      'Tìm các tệp PDF giống hệt nhau. Trang chỉ đối chiếu, không tự xóa gì.',
      {
        open: [{ click: `${tabs} >> Tài liệu trùng`, until: `${tabs}[aria-selected="true"] >> Tài liệu trùng`, close: `${tabs} >> Tài liệu` }],
        points: [
          ['Năm con số', 'Tệp đã quét, nhóm trùng, tệp dư, tệp không bản ghi nào dùng, bản ghi thiếu tệp.'],
          ['Quét lại', 'Đối chiếu lại toàn bộ kho tệp.'],
          ['Xóa', 'Xóa hẳn một bản trùng sau khi xác nhận. Bản đang dùng duy nhất thì không xóa được.'],
        ],
      }),
  );
};

export const systemSteps = (v: TourViewer): TourStep[] => part('Hệ thống & Bảo mật',
  v.has('PERMISSION_VIEW') ? lockChapter() : [],
  v.has('USER_VIEW') ? userChapter() : [],
  v.has('ROLE_VIEW') ? roleChapter() : [],
  v.has('PERMISSION_VIEW') ? permissionChapter() : [],
  v.has('UNIT_VIEW') ? unitChapter() : [],
  v.has('SECLEVEL_VIEW') ? levelChapter() : [],
  v.has('RANK_VIEW') ? rankChapter() : [],
  v.has('POSITION_VIEW') ? positionChapter() : [],
  v.has('AUDIT_VIEW') ? logChapter() : [],
  v.has('AI_SYNC') ? healthChapter(v) : [],
  v.has('SESSION_VIEW') ? sessionChapter() : [],
  v.has('DOC_TRASH_VIEW') ? trashChapter(v) : [],
);
