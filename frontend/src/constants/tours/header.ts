/** Hướng dẫn thanh đầu trang (cả hai cổng), đi tiếp sang trang "Gửi yêu cầu hỗ trợ" */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { Tour, TourStep, TourViewer } from '../../types/tour';
import { chapter, d, joinVi, step } from './shared';

const brand = (training: boolean): TourStep[] =>
  chapter('Nhận diện', {},
    step('h-brand', ['#tour-nav-brand-pc', '#tour-nav-brand'], 'Logo và tên hệ thống',
      training
        ? 'Góc trái là logo Trường Quân sự Quân khu 7 và dòng chữ "Hệ thống quản lý đào tạo", cho biết đồng chí đang ở cổng điều hành. Bấm vào đây là về trang làm việc chính.'
        : 'Góc trái là logo Trường Quân sự Quân khu 7 và tên Trung tâm Dữ liệu số. Đang ở trang nào, bấm vào đây là về trang làm việc chính của đồng chí.'),
  );

const datahubSections = (v: TourViewer): TourStep[] => {
  const lectures = v.has('LECTURE_VIEW');
  const desk = v.has('DOC_UPLOAD') || v.has('DOC_EDIT') || v.has('DOC_PARSE');
  const compose = v.has('LECTURE_CREATE') || v.has('LECTURE_APPROVE') || v.has('LECTURE_DELETE');
  return chapter('Các mục chính', {},
    step('h-sections', ['#tour-nav-portal', '#tour-nav-lectures', '#tour-nav-library'],
      lectures ? 'Ba mục chính của hệ thống' : 'Hai mục chính của đồng chí',
      'Mỗi mục là một kho dữ liệu riêng. Mục đang mở được tô nền và gạch chân, nhìn là biết mình đang ở đâu. Trỏ chuột hoặc chạm vào mục để xổ ra các trang bên trong.',
      { union: true }),
    step('h-portal', [d('nav-panel-portal'), '#tour-nav-portal'], 'Văn bản số',
      'Công văn, quyết định, kế hoạch, báo cáo đã số hoá, kèm bảng chỉ số và biểu đồ tiến độ.',
      {
        ui: v.hasUnit || desk ? 'nav-portal' : undefined,
        points: [
          ['Kho dữ liệu chung', 'Tra cứu văn bản toàn trường trong phạm vi được xem.'],
          v.hasUnit && [`Đơn vị${v.unit ? `: ${v.unit}` : ''}`, 'Văn bản do đơn vị đồng chí và đơn vị trực thuộc ban hành.'],
          desk && ['Đăng tải và tiếp nhận', 'Đưa văn bản mới vào kho, sửa, xoá và xem đề xuất chờ duyệt.'],
        ],
      }),
    lectures && step('h-lectures', [d('nav-panel-lectures'), '#tour-nav-lectures'], 'Bài giảng số',
      'Bài giảng điện tử, từ lúc soạn, duyệt cho đến lúc mở ca dạy trên lớp.',
      {
        ui: 'nav-lectures',
        points: [
          ['Danh sách bài giảng', 'Bài đã xuất bản: mở đọc và mở ca dạy.'],
          compose && ['Soạn và duyệt', 'Soạn bài mới, gửi duyệt, phê duyệt và theo dõi tiến độ.'],
          ['Lịch sử giảng dạy', 'Các ca đã dạy, thời lượng và lớp học.'],
        ],
      }),
    step('h-library', [d('nav-panel-library'), '#tour-nav-library'], 'Thư viện số',
      'Giáo trình, sách, tạp chí và công trình nghiên cứu, đọc trong phòng đọc lật trang.',
      {
        ui: 'nav-library',
        points: [
          ['Kho thư viện', 'Kệ sách chung của Nhà trường.'],
          ['Tủ sách cá nhân', 'Sách đang đọc dở, đã đọc và đã yêu thích của đồng chí.'],
        ],
      }),
  );
};

const trainingSections = (v: TourViewer): TourStep[] =>
  chapter('Các mục chính', {},
    step('h-monitor', ['#tour-nav-classrooms'], 'Giám sát',
      'Bảng điều hành toàn trường: tài liệu, thư viện, bài giảng, an ninh trong ngày và sơ đồ giảng đường theo thời gian thực.',
      { note: 'Văn bản số, Bài giảng số và Thư viện số được thao tác ở cổng Trung tâm Dữ liệu số; số liệu của cả ba được tổng hợp về đây.' }),
    v.isManager && step('h-admin', ['#tour-nav-admin'], 'Quản trị',
      'Toàn bộ danh mục và cấu hình: người dùng, vai trò, quyền, đơn vị, danh mục của ba kho dữ liệu, nhật ký, phiên online và thùng rác.'),
  );

const utilities = (v: TourViewer, training: boolean): TourStep[] => {
  const approver = v.has('APPROVAL_VALIDATE') || v.isAdmin;
  const tasks = joinVi([
    approver && (!training || v.isManager) && 'yêu cầu chờ đồng chí duyệt',
    !training && 'đề xuất sửa văn bản do đồng chí đăng',
    !training && v.has('LECTURE_APPROVE') && 'bài giảng chờ duyệt',
    v.clearance >= 4 && 'mã PIN mới được cấp',
  ]);
  return chapter('Tiện ích', {},
    step('h-device', ['#tour-device-switch'], 'Chế độ máy tính và iPad',
      'Hệ thống tự nhận thiết bị và sắp lại giao diện cho vừa. Đồng chí vẫn có thể tự chọn khi cần.',
      {
        points: [
          ['Hình màn hình', 'Bố cục rộng cho máy tính, dùng chuột và bàn phím.'],
          ['Hình máy bảng', 'Bố cục iPad, nút to để chạm bằng ngón tay.'],
          ['Auto, Tay', 'Auto là tự nhận. Tự chọn thì nhãn đổi thành Tay; bấm Tay để về tự nhận.'],
        ],
      }),
    step('h-theme', ['#tour-theme-toggle'], 'Nền sáng hoặc nền tối',
      'Bấm một lần để đổi màu nền toàn hệ thống. Nền tối dịu mắt khi trực đêm hoặc khi trình chiếu.',
      { note: 'Mỗi phiên đăng nhập mới bắt đầu bằng nền sáng.' }),
    step('h-bell', ['#tour-bell'], 'Chuông "Việc cần xử lý"',
      'Gom những việc đang chờ chính đồng chí, không phải thông báo chung.',
      {
        points: [
          ['Số đỏ', 'Số việc chưa đọc.'],
          ['Chấm nhỏ', 'Đã đọc hết nhưng vẫn còn việc chưa làm.'],
          ['Tự cập nhật', 'Cứ 30 giây kiểm tra một lần; có việc mới thì chuông rung.'],
        ],
      }),
    step('h-bell-panel', ['.u074-pan'], 'Bên trong bảng việc',
      tasks ? `Với quyền của đồng chí, bảng này báo ${tasks}.` : 'Việc đến tay đồng chí sẽ hiện ở bảng này.',
      {
        open: [{ click: '#tour-bell button', until: '.u074-pan:not(.is-closed)', close: '#tour-bell button' }],
        points: [
          ['Tất cả, Chưa đọc', 'Hai thẻ để lọc danh sách.'],
          ['Đánh dấu đã đọc', 'Tắt số đỏ. Việc vẫn nằm đó cho tới khi làm xong.'],
          ['Bấm một việc', 'Đi thẳng tới nơi xử lý việc đó.'],
        ],
        note: training && !v.isManager
          ? 'Việc duyệt văn bản và bài giảng được báo ở chuông của cổng Trung tâm Dữ liệu số.'
          : undefined,
      }),
    step('h-ai', ['#tour-ai-button'], 'Trợ lý AI',
      'Mở khung hỏi đáp ở cạnh phải. Hỏi bằng tiếng Việt như khi nói chuyện; trợ lý chỉ tìm trong tài liệu đồng chí được phép xem rồi trả lời kèm nguồn.',
      { figure: 'ai-chat', note: 'Chấm xanh trên nút: sẵn sàng. Chấm vàng: đang kiểm tra kết nối hoặc chỉ trả lời được ở mức hạn chế.' }),
  );
};

const account = (v: TourViewer): TourStep[] =>
  chapter('Tài khoản', {},
    step('h-account', ['#tour-account-button'], 'Nút tài khoản',
      `Hiện chữ viết tắt tên, họ tên và cấp mật của đồng chí (${v.clearanceName}). Chấm xanh ở góc ảnh đại diện là máy chủ đang kết nối. Bấm để mở bảng tài khoản.`),
    step('h-info', [d('account-info'), '#tour-account-menu'], 'Thẻ thông tin của đồng chí',
      'Phần đầu bảng cho biết chính xác ai đang đăng nhập trên máy này.',
      {
        ui: 'account-menu',
        points: [
          ['Trạng thái', '"Đang trực tuyến", hoặc nút "Mất kết nối" để bấm thử lại.'],
          ['Nhãn cấp mật', `${v.clearanceName}: cấp cao nhất đồng chí được xem.`],
          ['Họ tên, đơn vị', 'Cấp bậc, chức vụ và đơn vị công tác.'],
          ['Vai trò hệ thống', 'Các vai trò đang được cấp, quyết định đồng chí thấy gì.'],
        ],
      }),
    step('h-support', [d('account-support'), '#tour-account-menu'], 'Gửi yêu cầu hỗ trợ',
      'Mở trang theo dõi mọi yêu cầu của đồng chí: cấp mã PIN, sửa hoặc xoá văn bản, xin quyền… Chương sau sẽ dẫn qua trang này.',
      { ui: 'account-menu' }),
    v.isAdmin && step('h-admin-tools', [d('account-screenshot'), d('account-perf'), d('account-ai-settings')], 'Công cụ của Quản trị viên',
      'Ba mục chỉ tài khoản Quản trị viên nhìn thấy.',
      {
        ui: 'account-menu',
        union: true,
        optional: true,
        points: [
          ['Cho phép chụp màn hình', 'Tạm mở khoá chụp trên trình duyệt này để kiểm thử. Xong việc nhớ tắt.'],
          ['Đo hiệu năng hệ thống', 'Mở bảng đo tốc độ; phím tắt Ctrl+Shift+M.'],
          ['Cài đặt AI', 'Chỉnh cách trợ lý AI hoạt động.'],
        ],
      }),
    step('h-guide', [d('account-guide'), '#tour-account-menu'], 'Hướng dẫn sử dụng',
      'Mở lại màn chào này bất cứ lúc nào. Trên từng trang còn có nút "Khám phá hệ thống" để xem riêng phần đó.',
      { ui: 'account-menu' }),
    step('h-logout', ['#tour-account-logout'], 'Đăng xuất',
      'Bấm khi rời máy, nhất là máy dùng chung.',
      {
        ui: 'account-menu',
        note: 'Mỗi tài khoản chỉ đăng nhập ở một nơi. Máy khác chỉ vào thay được khi phiên cũ ngừng thao tác hơn 3 phút.',
      }),
  );

const support = (v: TourViewer): TourStep[] => {
  const pin = v.clearance >= 4;
  const tab = (label: string, key: string) => [{ click: `.u416sd [role="tab"] >> ${label}`, until: `#u416sd-p-${key}.is-on` }];
  return chapter('Gửi yêu cầu hỗ trợ', { path: ROUTE_PATHS.MY_APPROVALS },
    step('s-hero', [d('support-hero')], 'Đơn từ tự lập',
      'Đồng chí không phải soạn đơn: khi làm một việc cần cấp trên duyệt, hệ thống tự tạo yêu cầu và ghi lại ở trang này. Nút "Làm mới" tải trạng thái mới nhất.',
      { points: [['Thường gặp', 'Cấp mã PIN, sửa văn bản, xoá văn bản, cấp quyền, gán vai trò, đổi mật khẩu.']] }),
    pin && step('s-pin', ['.u416sd'], 'Mã PIN của đồng chí',
      'Tài liệu Tối mật và Tuyệt mật, ngoài quét vân tay, còn đòi mã PIN 6 số. Nút "Mã PIN của tôi" là nơi xem lại hoặc xin cấp mã.',
      {
        open: tab('Mã PIN', 'pin'),
        points: [
          ['Mã mới cấp', 'Xem được một lần; lần sau phải quét đúng vân tay của đồng chí.'],
          ['Chưa có mã', 'Bấm "Gửi yêu cầu cấp mã PIN", Quản trị viên hoặc Nhân viên IT sẽ duyệt.'],
          ['Chưa đăng ký vân tay', 'Liên hệ Quản trị viên để đăng ký trước.'],
          ['Giữ bí mật', 'Không đưa mã cho người khác; nghi bị lộ thì xin cấp mã mới.'],
        ],
      }),
    step('s-overview', ['.u416sd'], 'Tổng quan yêu cầu',
      'Cho biết còn bao nhiêu yêu cầu đang chờ và bao nhiêu phần trăm đã được xử lý.',
      { open: tab('Tổng quan', 'overview') }),
    step('s-recent', ['.u416sd'], 'Vừa được quyết định',
      'Hai yêu cầu gần nhất đã có kết quả, ghi rõ "Đã duyệt" hoặc "Không được duyệt".',
      { open: tab('Gần đây', 'recent') }),
    !pin && step('s-how', ['.u416sd'], 'Cách một yêu cầu được gửi',
      'Ba bước ngắn: đồng chí làm thao tác cần duyệt, hệ thống tự gửi yêu cầu, kết quả hiện ở danh sách bên cạnh.',
      { open: tab('Cách gửi', 'guide') }),
    step('s-filter', ['[role="tablist"][aria-label="Lọc yêu cầu theo trạng thái"]'], 'Lọc theo trạng thái',
      'Tất cả, Đang chờ, Đã duyệt, Từ chối. Con số trên mỗi nút là số yêu cầu của nhóm đó.'),
    step('s-list', ['#qk7-my-requests'], 'Danh sách yêu cầu của đồng chí',
      'Mỗi dòng là một yêu cầu, ghi loại việc, quyền cần xin, lý do đề xuất và lý do từ chối nếu có.',
      {
        points: [
          ['Trạng thái', 'Chờ người đăng xem, Chờ duyệt, Đã duyệt, Đang thực thi, Đã duyệt và thực thi, Đã bị từ chối, Thực thi lỗi.'],
          ['Rút lại đề xuất', 'Chỉ rút được khi còn "Chờ người đăng xem".'],
          ['Đề xuất gửi tới đồng chí', 'Ai đề xuất sửa văn bản do đồng chí đăng thì một khung riêng hiện phía trên: so nội dung cũ, mới rồi "Từ chối" hoặc "Chuyển lên cấp trên duyệt". Để quá hạn thì tự chuyển lên.'],
        ],
      }),
  );
};

export const headerTour = (v: TourViewer, training: boolean): Tour => ({
  id: 'header',
  name: 'Thanh đầu trang',
  summary: training
    ? 'Logo, mục điều hành, chuông việc, trợ lý AI, tài khoản và yêu cầu hỗ trợ'
    : 'Logo, các mục chính, chuông việc, trợ lý AI, tài khoản và yêu cầu hỗ trợ',
  steps: [
    ...(training && v.pad && v.isManager
      ? chapter('Nhận diện', {},
          step('h-menu', [d('adm-menu')], 'Nút mở danh mục quản trị',
            'Trên màn hình hẹp, danh mục quản trị được gập lại. Bấm nút ba gạch để mở.', { optional: true }))
      : []),
    ...brand(training),
    ...(training ? trainingSections(v) : datahubSections(v)),
    ...utilities(v, training),
    ...account(v),
    ...support(v),
  ],
});
