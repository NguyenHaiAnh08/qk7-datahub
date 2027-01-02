/** Giám sát: tổng quan → tài liệu, thư viện → bài giảng, an ninh → sơ đồ giảng đường. Công thức lấy đúng theo mã trang. */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { Tour, TourStep, TourViewer } from '../../types/tour';
import { chapter, d, part, step } from './shared';

const AT = { path: ROUTE_PATHS.CLASSROOMS };
/** Khối tổng quan thu gọn được: mở ra trước khi chỉ vào bên trong */
const OPEN_PANEL = { ...AT, open: [{ click: `${d('mon-collapse')}[aria-expanded="false"]`, until: d('mon-kpi') }] };
const nth = (name: string, n: number) => `${d(name)} > :nth-child(${n})`;

const overview = (): TourStep[] =>
  part('Tổng quan toàn hệ thống',
    chapter('Làm quen', AT,
      step('g-hero', [d('mon-hero')], 'Trang Giám sát',
        'Một màn hình để thủ trưởng nắm tình hình toàn trường. Đọc từ trên xuống: tổng quan, tài liệu, thư viện, bài giảng, an ninh, rồi sơ đồ giảng đường.'),
      step('g-refresh', [d('mon-refresh'), d('mon-hero')], 'Làm mới toàn trang',
        'Lấy số liệu mới nhất cho mọi khối trên trang.'),
      step('g-scope', [d('mon-ov-head')], 'Số liệu đang tính trong phạm vi nào',
        'Ngay dưới tên khối ghi phạm vi đơn vị, cấp tài liệu cao nhất được tính và giờ cập nhật. Số liệu của người giới hạn phạm vi chỉ gồm đơn vị mình.',
        { note: 'Khối nào tải lỗi sẽ có cảnh báo vàng kèm tên khối; các khối còn lại vẫn đúng.' }),
      step('g-collapse', [d('mon-collapse')], 'Thu gọn hoặc mở rộng',
        'Gập cả khối tổng quan khi muốn xem thẳng sơ đồ giảng đường.'),
    ),
    chapter('Bốn thẻ chỉ số', OPEN_PANEL,
      step('g-kpi', [d('mon-kpi')], 'Bốn con số chủ chốt',
        'Mỗi thẻ gồm số chính, nhãn góc, thanh tỷ lệ và một dòng chú thích bên dưới.',
        { figure: 'kpi-card' }),
      step('g-kpi-doc', [nth('mon-kpi', 1)], 'Tài liệu số',
        'Số văn bản trong kho, tính đến cấp mật đồng chí được xem.',
        {
          points: [
            ['Nhãn góc', 'Số văn bản thêm trong 7 ngày.'],
            ['Thanh tỷ lệ', 'Phần thêm trong 30 ngày so với toàn kho.'],
          ],
        }),
      step('g-kpi-approve', [nth('mon-kpi', 2)], 'Chờ phê duyệt',
        'Tổng hồ sơ đang chờ: đề xuất sửa văn bản cộng yêu cầu quyền.',
        {
          points: [
            ['Nhãn góc', '"Không tồn đọng" hoặc "Cần xử lý".'],
            ['Thanh tỷ lệ', 'Trong số đang chờ, bao nhiêu là đề xuất sửa, bao nhiêu là yêu cầu (YC).'],
          ],
        }),
      step('g-kpi-lecture', [nth('mon-kpi', 3)], 'Bài giảng đã phát hành',
        'Bài đã duyệt xong, sẵn sàng đem lên lớp.',
        {
          points: [
            ['% sẵn sàng', 'Bài đã phát hành trên tổng số bài.'],
            ['Dòng cuối', 'Số ca đang giảng trực tiếp lúc này.'],
          ],
        }),
      step('g-kpi-hours', [nth('mon-kpi', 4)], 'Giờ giảng hôm nay',
        'Tổng thời lượng các ca đã kết thúc trong ngày.',
        {
          points: [
            ['Nhãn góc', 'Số ca đã xong hôm nay.'],
            ['Thanh tỷ lệ', 'Hôm nay chiếm bao nhiêu trong 30 ngày.'],
            ['Cảnh báo đỏ', 'Có ca quá 4 giờ chưa được đóng.'],
          ],
        }),
    ),
    chapter('Ba đồng hồ sức khỏe', OPEN_PANEL,
      step('g-gauges', [d('mon-gauges')], 'Đọc nhanh bằng đồng hồ',
        'Ba đồng hồ tóm tắt ba việc cần nhìn đầu tiên mỗi ngày.',
        { figure: 'gauge' }),
      step('g-ready', [nth('mon-gauges', 1)], 'Độ sẵn sàng bài giảng',
        'Số bài đã xuất bản chia cho tổng số bài. Chỉ tiêu 90%: đạt thì xanh, chưa đạt thì vàng.'),
      step('g-flow', [nth('mon-gauges', 2)], 'Thông suốt phê duyệt',
        'Đạt 100% khi không còn hồ sơ nào chờ. Còn tồn thì tính: số văn bản chia cho tổng văn bản cộng hồ sơ chờ. Chỉ tiêu 95%.'),
      step('g-safe', [nth('mon-gauges', 3)], 'An toàn an ninh 24 giờ',
        'Bắt đầu từ 100%, mỗi sự cố chưa rà soát (đăng nhập sai, cố chụp màn hình) trừ 10%.',
        {
          points: [
            ['Xanh', 'Không còn sự cố chưa rà soát.'],
            ['Vàng', '1 đến 2 sự cố.'],
            ['Đỏ', 'Từ 3 sự cố; dưới 40% thì có khung báo động riêng.'],
          ],
        }),
    ),
  );

const stores = (): TourStep[] =>
  part('Tài liệu và thư viện',
    chapter('Hệ thống tài liệu', OPEN_PANEL,
      step('g-docs', [d('mon-docs')], 'Khối tài liệu',
        'Ba biểu đồ: theo cấp mật, theo đơn vị ban hành và theo loại. Chỉ tính tài liệu trong cấp được phép xem.',
        { note: 'Nút "Mở tài liệu đơn vị" thuộc cổng Trung tâm Dữ liệu số; muốn mở từng văn bản, đồng chí đăng nhập cổng đó.' }),
      step('g-levels', [d('mon-doc-levels')], 'Phân bổ 5 cấp độ mật',
        'Mỗi cột là số văn bản của một cấp. Cấp 3 đến 5 bắt buộc quét vân tay khi mở.'),
      step('g-units', [d('mon-doc-units')], 'Theo đơn vị ban hành',
        'Xếp hạng các đơn vị ban hành nhiều nhất, kèm số lượng và tỷ trọng phần trăm. Thanh dài hơn là nhiều hơn.'),
      step('g-types', [d('mon-doc-types')], 'Theo loại văn bản',
        'Vòng tròn các loại văn bản; số ở giữa là tổng. Rê chuột vào lát hoặc tên loại để xem số lượng.'),
    ),
    chapter('Thư viện số', OPEN_PANEL,
      step('g-lib', [d('mon-lib')], 'Khối thư viện',
        'Kho sách công khai toàn trường; người đọc và hàng chờ tính trong phạm vi đơn vị nếu tài khoản bị giới hạn.',
        { optional: true }),
      step('g-lib-kpi', [d('mon-lib-kpi')], 'Bốn con số thư viện',
        'Kho, người đọc, tiến độ đọc và việc chờ duyệt.',
        {
          optional: true,
          points: [
            ['Tài liệu thư viện', 'Số đầu sách, thêm trong 30 ngày và dung lượng.'],
            ['Người đọc 7 ngày', 'Số người đã đọc trong tuần và lượt đang đọc.'],
            ['Tiến độ đọc', 'Đang đọc, đã đọc xong và tỷ lệ hoàn thành.'],
            ['Chờ duyệt', 'Hồ sơ đăng mới và đề xuất sửa; số cuốn trong thùng rác.'],
          ],
        }),
      step('g-lib-donut', [d('mon-lib-donut')], 'Cơ cấu theo thể loại',
        'Kho sách gồm những thể loại nào, mỗi loại bao nhiêu cuốn.', { optional: true }),
      step('g-lib-top', [d('mon-lib-top')], 'Nhiều người đọc nhất',
        'Năm cuốn đứng đầu theo số lượt đọc; huy hiệu số là thứ hạng.', { optional: true }),
      step('g-lib-store', [d('mon-lib-store')], 'Quy mô kho lưu trữ',
        'Tổng dung lượng, trung bình mỗi cuốn và các chỉ số phụ.',
        {
          optional: true,
          points: [
            ['Vòng "Nguyên vẹn"', 'Phần sách đang lưu hành, không nằm trong thùng rác.'],
            ['Bốn ô nhỏ', 'Tổng số trang, dung lượng trung bình, tổng lượt xem, thùng rác.'],
            ['Thanh trạng thái', 'Lưu hành, chờ duyệt, thùng rác.'],
          ],
        }),
    ),
  );

const trainingAndSecurity = (v: TourViewer): TourStep[] => {
  const audit = v.has('AUDIT_VIEW');
  const actions = [{ click: `${d('mon-sec-actions')} button >> cảnh báo`, until: d('mon-sec-details'), close: `${d('mon-sec-actions')} button >> Ẩn chi tiết` }];
  return part('Bài giảng và an ninh',
    chapter('Bài giảng số và ca dạy', OPEN_PANEL,
      step('g-lectures', [d('mon-lectures')], 'Tình hình huấn luyện',
        'Thanh cơ cấu chia toàn bộ bài thành ba phần, bên dưới là ba con số cần theo dõi.',
        {
          points: [
            ['Đã phát hành', 'Sẵn sàng giảng dạy.'],
            ['Chờ duyệt', 'Đang ở tầng Khoa hoặc Ban Giám hiệu.'],
            ['Nháp, khác', 'Đang soạn hoặc bị trả lại.'],
            ['Ca đang diễn ra', 'Số phòng đang dạy.'],
            ['Ca quá giờ', 'Quá 4 giờ chưa đóng; ô chuyển đỏ khi có.'],
          ],
        }),
    ),
    chapter('An ninh 24 giờ', OPEN_PANEL,
      step('g-security', [d('mon-security')], 'An ninh trong 24 giờ qua',
        'Nhãn góc cho biết còn bao nhiêu cảnh báo chưa rà soát. Thanh bên dưới chia sự kiện theo ba loại.',
        {
          points: [
            ['Chặn chụp màn hình', 'Số lần hệ thống chặn được.'],
            ['Đăng nhập lỗi', 'Số lần gõ sai thông tin.'],
            ['Xem mật (2FA)', 'Số lần mở tài liệu mật đã xác thực vân tay.'],
          ],
          note: v.isManager && audit ? 'Liên kết "Nhật ký" mở thẳng nhật ký kiểm toán trong Quản trị.' : undefined,
        }),
      step('g-sec-cards', [d('mon-sec-cards')], 'Ba ô số liệu an ninh',
        'Ô chuyển đỏ khi còn sự kiện chưa rà soát; đã rà soát thì ghi rõ.',
        {
          points: [
            ['Đăng nhập thất bại', 'Tăng bất thường có thể là dò mật khẩu.'],
            ['Cố chụp màn hình', 'Hệ thống đã chặn; cần nhắc người vi phạm.'],
            ['Xem mật Cấp 3–5', 'Theo dõi ai đang khai thác tài liệu mật.'],
          ],
        }),
      audit && step('g-sec-actions', [d('mon-sec-actions')], 'Rà soát cảnh báo',
        'Khi có sự kiện trong ngày, người được quyền kiểm toán xem chi tiết rồi bấm "Xác nhận đã rà soát". Hướng dẫn chỉ mở xem, không xác nhận.',
        { optional: true }),
      audit && step('g-sec-details', [d('mon-sec-details')], 'Danh sách cảnh báo gần nhất',
        'Mỗi dòng ghi loại sự kiện, tài khoản, đơn vị, ghi chú và giờ xảy ra; dòng đã xử lý có nhãn "Đã rà soát".',
        { open: actions, optional: true }),
      step('g-critical', [d('mon-critical')], 'Báo động mức trầm trọng',
        v.isManager
          ? 'Ba nút xử lý theo thứ tự: mở Nhật ký, ngắt Phiên online đáng ngờ, khóa tài khoản tái phạm.'
          : 'Đề nghị Quản trị viên kiểm tra Nhật ký, ngắt phiên đáng ngờ và khóa tài khoản tái phạm.',
        { optional: true }),
    ),
  );
};

const rooms = (v: TourViewer): TourStep[] => {
  const inspector = [{
    click: `${d('live-rooms')} > div`,
    until: `${d('live-dock')}, aside[aria-label^="Chi tiết "]`,
    close: '[title="Đóng bảng chi tiết"], [aria-label="Đóng chi tiết giảng đường"]',
  }];
  const modes = '[aria-label="Chuyển chế độ hiển thị giảng đường"] [role="tab"]';
  const list = [{ click: `${modes} >> Danh sách`, until: d('live-list'), close: `${modes} >> Sơ đồ giảng đường` }];
  return part('Giảng đường',
    chapter('Toàn cảnh phòng học', AT,
      step('g-live-kpi', [d('live-kpi')], 'Bốn thẻ giảng đường',
        'Tình trạng phòng học lúc này, tự cập nhật mỗi 10 giây.',
        {
          points: [
            ['Tổng phòng học', 'Số phòng, số khu và tỷ lệ sẵn sàng phục vụ.'],
            ['Đang giảng dạy', 'Số ca đang mở và tỷ lệ khai thác phòng.'],
            ['Phòng trống sẵn sàng', 'Có thể điều phối lịch ngay.'],
            ['Bảo trì, cảnh báo', 'Phòng đang khóa sửa chữa; số ca quá giờ.'],
          ],
          note: 'Thanh "Trạng thái mặt bằng" bên dưới chia phòng thành đang dạy, trống và bảo trì.',
        }),
      step('g-compare', [d('live-compare')], 'Đối chiếu sức chứa và phòng sẵn sàng theo khu',
        'Mỗi khu hai cột: tổng số phòng và số phòng trống sẵn sàng. Cột xanh lá thấp xa cột xanh dương là khu đang kín.',
        {
          points: [['Bấm vào cột', 'Mở nhanh sơ đồ của khu đó bên dưới; nhãn "Đang xem khu" bấm × để bỏ.']],
          note: 'Ở đây sức chứa tính bằng số phòng, không phải số chỗ ngồi.',
        }),
    ),
    chapter('Sơ đồ giảng đường', AT,
      step('g-toolbar', [d('live-toolbar')], 'Theo dõi trực tiếp',
        'Chấm sáng báo đang cập nhật trực tiếp, kèm giờ cập nhật gần nhất.',
        {
          points: [
            ['Sơ đồ giảng đường', 'Xem phòng theo từng khu, từng tầng.'],
            ['Danh sách', 'Xem các ca đang dạy, con số là số ca.'],
            ['Làm mới', 'Cập nhật ngay, không chờ 10 giây.'],
          ],
        }),
      step('g-map-head', [d('live-map-head'), d('live-map')], 'Sơ đồ giảng đường của khu',
        'Tên khu đang xem nằm trên đầu sơ đồ, ví dụ "Sơ Đồ Giảng Đường: Khu Giảng đường A".'),
      step('g-buildings', ['[aria-label="Chọn khu giảng đường"]', d('live-map')], 'Chọn khu giảng đường',
        'Mỗi nút một khu, ghi tổng phòng, số trống và số đang dạy; khu đang có ca hiện chấm đỏ.'),
      step('g-status', ['[aria-label="Lọc giảng đường theo trạng thái"]', d('live-map')], 'Lọc theo trạng thái',
        'Tất cả, Đang dạy, Trống, Bảo trì; con số là số phòng mỗi nhóm trong khu.'),
      step('g-rooms', [`${d('live-rooms')} > div`, d('live-rooms'), d('live-map')], 'Đọc một ô phòng',
        'Màu và nhãn góc nói ngay tình trạng phòng. Mỗi ô có mã phòng, tầng, sức chứa, ca đang dạy hoặc ca tiếp theo.',
        { figure: 'room-states' }),
      step('g-room-paging', [d('live-paging')], 'Chuyển trang phòng', 'Mỗi trang 30 phòng.', { optional: true }),
    ),
    chapter('Chi tiết một phòng', AT,
      step('g-inspector', [d('live-dock'), 'aside[aria-label^="Chi tiết "]', d('live-rooms')], 'Bấm một phòng để xem chi tiết',
        'Bảng bên cạnh cho biết phòng đang dạy gì, ai dạy, lớp nào, sĩ số và đã dạy bao lâu.',
        {
          open: inspector,
          optional: true,
          points: [
            ['Mở rộng', 'Phóng bảng thành ngăn kéo rộng.'],
            v.has('CLASSROOM_MANAGE') && ['Bảo trì', 'Nút cờ-lê khóa phòng sửa chữa hoặc mở lại.'],
            ['Lịch hôm nay', 'Các ca đã và đang dạy trong phòng.'],
            v.isAdmin && ['Kết thúc ca dạy', 'Quản trị viên đóng hộ ca bị quên; luôn hỏi xác nhận.'],
          ],
        }),
    ),
    chapter('Danh sách ca dạy', AT,
      step('g-list', [d('live-list')], 'Xem theo danh sách',
        'Toàn bộ ca đang dạy xếp thành danh sách: phòng, bài, giảng viên, sĩ số, số phút. Ca quá giờ có nhãn cảnh báo.',
        { open: list, note: 'Không có ca nào thì danh sách báo tất cả giảng đường đang trống.' }),
    ),
    chapter('Kết thúc', AT,
      step('g-routine', null, 'Nhịp theo dõi gợi ý mỗi ngày',
        'Bốn lượt nhìn là nắm được tình hình.',
        {
          points: [
            ['1', 'Ba đồng hồ: sẵn sàng, phê duyệt, an ninh.'],
            ['2', 'Hồ sơ chờ duyệt còn tồn không.'],
            ['3', 'Cảnh báo an ninh đã rà soát chưa.'],
            ['4', 'Sơ đồ phòng: có ca nào quá giờ.'],
          ],
        }),
    ),
  );
};

export const giamsatTour = (v: TourViewer): Tour => ({
  id: 'giamsat',
  name: 'Giám sát',
  summary: 'Từng con số, biểu đồ, thư viện, bài giảng, an ninh và sơ đồ giảng đường',
  path: ROUTE_PATHS.CLASSROOMS,
  steps: [...overview(), ...stores(), ...trainingAndSecurity(v), ...rooms(v)],
});
