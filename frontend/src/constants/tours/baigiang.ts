/** Bài giảng số: xem và dạy → soạn và duyệt hai tầng → lịch sử giảng dạy */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { Tour, TourStep, TourViewer } from '../../types/tour';
import { chapter, d, part, step } from './shared';

const DETAIL = '[aria-label="Hồ sơ bài giảng"]';
const CARD = [d('lecture-card'), '#tour-lecture-list'];
const READ = [d('lecture-read'), ...CARD];

const access = (v: TourViewer) => ({
  create: v.has('LECTURE_CREATE'),
  approve: v.has('LECTURE_APPROVE'),
  compose: v.has('LECTURE_CREATE') || v.has('LECTURE_APPROVE') || v.has('LECTURE_DELETE'),
  teach: v.has('SCHEDULE_START'),
});

const learn = (v: TourViewer): TourStep[] => {
  const { teach } = access(v);
  return part('Xem và dạy',
    chapter('Làm quen', { path: ROUTE_PATHS.LECTURES },
      step('l-intro', null, 'Từ trang soạn đến lớp học',
        'Một bài giảng đi qua bốn chặng trước khi đứng lớp. Hướng dẫn này đi đúng theo thứ tự đồng chí sẽ dùng.',
        { figure: 'approval-flow' }),
      step('l-hero', ['#tour-lecture-hero'], 'Danh sách bài giảng',
        'Trang này chỉ gồm bài đã xuất bản, tức là đã duyệt xong, sẵn sàng đọc và đem lên lớp.'),
      step('l-actions', [d('lec-actions'), '#tour-lecture-hero'], 'Nút ở đầu trang',
        '"Khám phá hệ thống" mở lại hướng dẫn này; "Làm mới" tải lại danh sách khi có bài vừa đăng.'),
    ),
    chapter('Tìm bài giảng', { path: ROUTE_PATHS.LECTURES },
      step('l-search', ['#tour-lecture-search'], 'Tìm theo tên hoặc mã bài',
        'Gõ một phần tên hay mã bài; danh sách lọc theo từng chữ. Bấm dấu X trong ô để xoá.'),
      step('l-subject', ['#tour-lecture-subject'], 'Lọc theo môn học',
        'Chọn một môn; chọn "Tất cả môn học" để hiện lại.'),
      step('l-view', ['#tour-lecture-view'], 'Lưới hoặc danh sách',
        'Lưới hiện thẻ to, nhiều thông tin; danh sách gọn, tiện so nhiều bài.'),
    ),
    chapter('Một bài giảng', { path: ROUTE_PATHS.LECTURES },
      step('l-card', CARD, 'Thông tin trên thẻ',
        'Nhìn thẻ là biết bài thuộc về ai, ở cấp nào và đang ở đâu trong quy trình.',
        {
          points: [
            ['Dòng đầu', 'Mã bài giảng do hệ thống tự đặt.'],
            ['Nhãn màu', 'Cấp mật và trạng thái; bốn chấm là bốn chặng đã qua.'],
            ['Phần giữa', 'Tên bài, môn học, khoa phụ trách, giảng viên biên soạn.'],
            ['Định dạng', 'PDF, HTML5 hay SCORM; có câu hỏi ôn thì ghi số câu.'],
          ],
        }),
      step('l-detail', [DETAIL], 'Xem chi tiết',
        'Hồ sơ bài giảng: môn, khoa, giảng viên, định dạng, số câu hỏi và các bước duyệt đã qua. Đọc bài cũng được ngay từ đây.',
        { open: [{ click: d('lecture-detail'), until: DETAIL, close: `${DETAIL} [aria-label="Đóng"]` }], optional: true }),
      step('l-read', READ, 'Đọc bài giảng',
        'Bài mở ngay trong trang, không tải về, không cài thêm gì. Bài Cấp 3 (Mật) phải quét vân tay trước khi mở.'),
      step('l-pdf', READ, 'Bài dạng PDF',
        'Nội dung theo từng trang; cuộn chuột hoặc vuốt để đọc tiếp.',
        {
          figure: 'lecture-pdf',
          points: [
            ['Vòng tiến độ', 'Đang ở trang mấy, được bao nhiêu phần trăm.'],
            ['Tải lại, Toàn màn hình', 'Nạp lại nội dung, hoặc phóng khung đọc ra hết màn hình.'],
            ['Chữ chìm', 'Mỗi trang in họ tên người xem và giờ xem.'],
          ],
        }),
      step('l-html5', READ, 'Bài tương tác HTML5, SCORM',
        'Có hình, tiếng và bài tập; người học bấm trực tiếp vào nội dung. Bài nhiều phần thì chọn phần ở thanh trên.',
        {
          figure: 'lecture-html5',
          points: [
            ['Minh họa', 'Xem thao tác mẫu từ đầu đến cuối.'],
            ['Hướng dẫn', 'Làm theo từng bước.'],
            ['Luyện tập', 'Tự làm, sai được nhắc.'],
            ['Kiểm tra', 'Tự đánh giá.'],
          ],
        }),
    ),
    chapter('Đứng lớp', { path: ROUTE_PATHS.LECTURES },
      teach && step('l-teach', [d('lecture-teach'), ...CARD], 'Nút "Mở ca dạy"',
        'Có trên bài đã xuất bản mà đồng chí là tác giả hoặc được phép giảng.'),
      teach && step('l-session', [d('session-form')], 'Khai báo trước giờ lên lớp',
        'Điền xong bấm bắt đầu là ca dạy chạy và hiện trên sơ đồ giảng đường. Hướng dẫn chỉ xem, không mở ca.',
        {
          open: [{
            click: '[data-level="1"] [data-tour="lecture-teach"], [data-level="2"] [data-tour="lecture-teach"]',
            until: d('session-form'),
            close: d('session-close'),
          }],
          optional: true,
          points: [
            ['Lớp học', 'Bắt buộc. Sĩ số lấy theo lớp.'],
            ['Khu, giảng đường', 'Bắt buộc. Phòng đang bận hoặc bảo trì bị khoá; lớp đông hơn sức chứa thì có cảnh báo.'],
            ['Loại ca', 'Giảng viên giảng dạy hoặc học viên tự học.'],
            ['Ghi chú', 'Tuỳ chọn.'],
          ],
        }),
      step('l-live', null, teach ? 'Trong giờ dạy' : 'Một giờ dạy diễn ra thế nào',
        'Bài giảng chiếm trọn màn hình để đưa lên máy chiếu, thông tin ca dạy gọn trên một thanh đầu.',
        {
          figure: 'session-live',
          points: [
            ['Thanh trên', 'Sĩ số, lớp, giảng đường, môn học và đồng hồ đếm phút.'],
            ['Tải lại', 'Nạp lại nội dung khi mạng chập chờn.'],
            ['Kết thúc ca dạy', 'Bấm khi hết giờ, rồi xác nhận.'],
          ],
          note: 'Phòng giảng nhắc khi gần 300 phút; ca quá 4 giờ bị đánh dấu "quá giờ" trên trang Giám sát.',
        }),
      step('l-end', null, 'Kết thúc và lưu lịch sử',
        'Hệ thống tự lưu thời gian, lớp và bài đã dạy để khoa và Nhà trường theo dõi.',
        { figure: 'session-end' }),
    ),
  );
};

const compose = (v: TourViewer): TourStep[] => {
  const { create, approve } = access(v);
  const form = [{
    click: '[data-tour="lec-actions"] button >> Soạn bài giảng mới',
    until: d('lec-form'),
    close: '[aria-label="Đóng hộp thoại"]',
  }];
  const reject = [{ click: d('lecture-reject'), until: d('reject-form'), close: d('reject-close') }];
  return part('Soạn và duyệt',
    chapter('Bàn làm việc', { path: ROUTE_PATHS.LECTURES_COMPOSE },
      step('c-actions', [d('lec-actions'), '#tour-lecture-hero'], 'Soạn và duyệt bài giảng',
        'Nơi soạn mới, gửi duyệt, phê duyệt và theo dõi bài của khoa.',
        {
          points: [
            create && ['Soạn bài giảng mới', 'Tạo một bài từ tệp PDF hoặc gói học liệu.'],
            ['Làm mới', 'Tải lại số liệu và danh sách.'],
            ['Đề xuất chờ duyệt', 'Chỉ hiện khi có yêu cầu xin xem hoặc xoá bài đang chờ đồng chí.'],
          ],
        }),
    ),
    chapter('Chỉ số', { path: ROUTE_PATHS.LECTURES_COMPOSE },
      step('c-kpi', [d('lec-kpi')], 'Bốn thẻ chỉ số bài giảng',
        'Mỗi thẻ vừa báo số vừa là nút lọc danh sách.',
        {
          points: [
            ['Tổng số bài giảng', 'Kèm số môn và số bài SCORM, PDF, HTML5. Bấm để bỏ lọc.'],
            ['Sẵn sàng giảng dạy', 'Bài đã xuất bản và tỷ lệ; ghi số bài Mật.'],
            ['Đang chờ duyệt', 'Số hồ sơ chờ Khoa và chờ BGH; bấm để xem hàng chờ.'],
            ['Bản nháp, cần sửa', 'Bài còn dang dở hoặc bị trả lại.'],
          ],
        }),
    ),
    chapter('Biểu đồ', { path: ROUTE_PATHS.LECTURES_COMPOSE },
      step('c-toggle', [d('lec-chart-toggle')], 'Thu gọn hoặc mở biểu đồ',
        'Ẩn biểu đồ khi chỉ cần làm việc với danh sách.'),
      step('c-flow', [d('lec-flow')], 'Luồng phê duyệt hai tầng',
        'Số bài đang nằm ở từng chặng: nháp, chờ Khoa, chờ BGH, đã xuất bản. Bấm một chặng để lọc đúng nhóm đó.'),
      step('c-donut', [d('lec-donut')], 'Cơ cấu bài giảng',
        'Vòng tròn đổi góc nhìn bằng ba nút.',
        {
          points: [
            ['Trạng thái', 'Tỷ trọng theo từng bước duyệt; bấm lát để lọc.'],
            ['Định dạng', 'PDF, HTML5, SCORM.'],
            ['Độ mật', 'Công khai, Nội bộ, Mật.'],
          ],
        }),
      step('c-subjects', [d('lec-subjects-chart')], 'Đối chiếu theo môn học',
        'Mỗi môn hai cột: tổng bài soạn và bài đã xuất bản. Thanh "Tỷ lệ hoàn thiện" cho biết toàn kho; bấm cột để xem bài của môn đó.'),
    ),
    chapter('Lọc hồ sơ', { path: ROUTE_PATHS.LECTURES_COMPOSE },
      step('c-find', ['#tour-lecture-search', '#tour-lecture-subject', '#tour-lecture-view'], 'Tìm, chọn môn, đổi kiểu xem',
        'Dùng như ở trang danh sách: gõ tên hoặc mã bài, chọn một môn học, chuyển giữa lưới và danh sách.',
        { union: true }),
      step('c-status', [d('lec-status')], 'Lọc theo trạng thái',
        'Chờ Khoa duyệt, Chờ BGH duyệt, Cần hiệu chỉnh, Bản nháp, Đã xuất bản.'),
      step('c-chips', ['[aria-label="Lọc nhanh bài giảng theo trạng thái"]'], 'Lọc nhanh một chạm',
        'Các nút trạng thái kèm số bài, bấm để lọc ngay.', { optional: true }),
      step('c-card', CARD, 'Thẻ bài giảng trên trang soạn',
        'Các nút trên thẻ đổi theo trạng thái bài và quyền của đồng chí; các bước sau giải thích từng nút.'),
    ),
    create ? chapter('Soạn bài mới', { path: ROUTE_PATHS.LECTURES_COMPOSE, open: form },
      step('c-new', ['[data-tour="lec-actions"] button >> Soạn bài giảng mới'], 'Bắt đầu một bài mới',
        'Bấm "Soạn bài giảng mới". Hướng dẫn mở biểu mẫu để giới thiệu, không tạo gì cả.', { open: undefined }),
      step('c-format', [d('lec-form-format'), d('lec-form')], 'Chọn định dạng',
        'Ba định dạng học liệu.',
        {
          points: [
            ['PDF', 'Giáo án, tài liệu dạng trang.'],
            ['HTML5 ActivePresenter', 'Bài tương tác đóng gói .zip.'],
            ['SCORM 2004', 'Gói học liệu chuẩn, đóng gói .zip.'],
          ],
        }),
      step('c-info', [d('lec-form-info')], 'Tiêu đề và môn học',
        'Hai ô bắt buộc. Mã bài giảng do hệ thống tự đặt.'),
      step('c-level', [d('lec-form-level')], 'Độ mật của bài',
        'Công khai, Nội bộ hoặc Mật. Bài Mật phải quét vân tay mới mở được.'),
      step('c-file', [d('lec-form-file')], 'Tệp học liệu',
        'Tệp .pdf, hoặc .zip với HTML5 và SCORM.'),
      step('c-submit-form', [d('lec-form-actions')], 'Tạo bài giảng',
        '"Tạo bài giảng" lưu thành Bản nháp; "Hủy" để thoát. Khi sẵn sàng, bấm "Gửi duyệt" trên thẻ bài.'),
    ) : [],
    chapter('Duyệt hai tầng', { path: ROUTE_PATHS.LECTURES_COMPOSE },
      step('c-path', null, 'Bài giảng đi qua đâu',
        'Tác giả "Gửi duyệt" từ bản nháp. Bài chỉ lên lớp được khi đủ cả hai tầng.',
        {
          figure: 'approval-flow',
          points: [
            ['Tầng 1', 'Chỉ huy Khoa có phạm vi đơn vị chứa bài (hoặc Quản trị viên, Nhân viên IT).'],
            ['Tầng 2', 'Chỉ huy Ban Giám hiệu (hoặc Quản trị viên, Nhân viên IT).'],
            ['Bị từ chối', 'Phải có lý do; bài về "Cần chỉnh sửa", sửa xong gửi lại.'],
            ['Sửa bài đã xuất bản', 'Thành "Bản mới" chờ duyệt; người học vẫn xem bản cũ đến khi duyệt xong.'],
          ],
        }),
      step('c-track', CARD, 'Làm sao biết đã duyệt xong',
        'Không có hạn duyệt cố định; theo dõi ngay trên thẻ bài.',
        {
          points: [
            ['Nhãn trạng thái', '"Chờ Khoa duyệt", "Chờ BGH duyệt", "Đã xuất bản".'],
            ['Bốn chấm', 'Chấm sáng tới đâu là qua tới đó.'],
            ['"Đã thẩm định"', 'Người có quyền đã cho ý kiến, còn chờ Chỉ huy xác nhận.'],
            ['Thông báo', 'Người duyệt có chuông báo; tác giả xem kết quả trên thẻ.'],
          ],
        }),
      step('c-send', [d('lecture-submit')], 'Nút "Gửi duyệt"',
        'Chỉ tác giả thấy, trên bài nháp hoặc bài bị trả lại.', { optional: true }),
      approve && step('c-approve', [d('lecture-approve')], 'Duyệt hoặc Thẩm định',
        'Chỉ huy và Quản trị viên thấy "Duyệt" (hoặc "Duyệt bản mới"). Người được cấp quyền khác thấy "Thẩm định": ghi ý kiến, chờ Chỉ huy xác nhận, và không được thẩm định bài của chính mình.',
        { optional: true }),
      approve && step('c-reject', [d('reject-form')], 'Từ chối phải ghi lý do',
        'Lý do đến tay tác giả để sửa đúng chỗ. Hướng dẫn chỉ mở xem, không gửi.',
        { open: reject, optional: true }),
      step('c-edit', [d('lecture-edit')], 'Chỉnh sửa',
        'Tác giả hoặc người cùng khoa sửa bài nháp, bài bị trả, bài đã xuất bản.', { optional: true }),
      step('c-delete', [d('lecture-delete')], 'Xóa',
        'Chuyển vào thùng rác của cổng quản trị, không mất ngay. Bài đang chờ duyệt thì không xoá được.', { optional: true }),
      step('c-paging', [d('lec-paging')], 'Chuyển trang', 'Xem tiếp khi có nhiều bài.', { optional: true }),
    ),
  );
};

const history = (): TourStep[] =>
  part('Lịch sử giảng dạy',
    chapter('Nhật ký ca dạy', { path: ROUTE_PATHS.LECTURES_HISTORY },
      step('h-hero', ['#tour-lecture-hero'], 'Lịch sử giảng dạy',
        'Mọi ca đã kết thúc được lưu ở đây. Giảng viên thấy ca của mình, chỉ huy thấy ca thuộc đơn vị mình.'),
      step('h-filter', [d('his-filter')], 'Lọc theo ngày',
        'Chọn khoảng ngày cần xem.'),
      step('h-kpi', [d('his-kpi')], 'Bốn con số tổng hợp',
        'Tính trong khoảng ngày đang chọn.',
        {
          points: [
            ['Tổng số ca đã dạy', 'Số ca đã kết thúc.'],
            ['Tổng giờ giảng bài', 'Cộng thời lượng mọi ca.'],
            ['Tổng lượt học viên', 'Cộng sĩ số các ca.'],
            ['Ca giảng viên trực tiếp', 'Số ca có giảng viên đứng lớp (không tính tự học).'],
          ],
        }),
      step('h-list', [d('his-list')], 'Từng ca đã dạy',
        'Tên bài, giảng viên, giảng đường, lớp, sĩ số và thời gian của mỗi ca.'),
      step('h-paging', [d('his-paging')], 'Chuyển trang', 'Mỗi trang 30 ca.', { optional: true }),
    ),
  );

export const baigiangTour = (v: TourViewer): Tour => {
  const { compose: canCompose, teach } = access(v);
  return {
    id: 'baigiang',
    name: 'Bài giảng số',
    summary: canCompose
      ? 'Xem bài, mở ca dạy, soạn bài, duyệt hai tầng và lịch sử'
      : teach ? 'Xem bài, mở ca dạy và lịch sử giảng dạy' : 'Tìm và xem bài giảng, lịch sử giảng dạy',
    path: ROUTE_PATHS.LECTURES,
    steps: [...learn(v), ...(canCompose ? compose(v) : []), ...history()],
  };
};
