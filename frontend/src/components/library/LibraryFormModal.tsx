import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Form, Input, Modal, Select, TreeSelect, Upload } from 'antd';
import type { InputRef } from 'antd';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  BookPlus,
  CheckCircle2,
  Clock,
  Eye,
  FilePenLine,
  FileText,
  ImagePlus,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { libraryService } from '../../services/libraryService';
import { buildUnitTree } from '../../utils/unitTree';
import { formatFileSize } from '../../utils/formatFileSize';
import { toast } from '../common/Toast';
import { LibraryCover } from './LibraryCover';
import { LibraryPdfDropzone } from './LibraryPdfDropzone';
import type { LibraryPdfDropzoneHandle } from './LibraryPdfDropzone';
import { LibraryYearDrumPicker } from './LibraryYearDrumPicker';
import type { Unit } from '../../types';
import type { LibraryCategory, LibraryItem, LibrarySaveResponse } from '../../types/library';
import './LibraryFormModal.css';

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface FormValues {
  title: string;
  category_id: string;
  author?: string;
  publisher?: string;
  publish_year?: number | null;
  issuing_unit_id?: string;
  summary?: string;
  note?: string;
}

interface DuplicateInfo {
  message: string;
  existingTitle?: string;
  existingCode?: string;
  pending?: boolean;
}

interface DockError {
  message: string;
  kind: 'missing-file' | 'validation' | 'general';
  fieldName?: keyof FormValues;
}

export interface LibraryFormModalProps {
  open: boolean;
  /** null = đăng tải mới */
  item: LibraryItem | null;
  categories: LibraryCategory[];
  units: Unit[];
  /** Người dùng được lưu thẳng (Admin / Chỉ huy) hay phải gửi đề xuất */
  direct: boolean;
  canParse: boolean;
  onClose: () => void;
  onSaved: (res: LibrarySaveResponse) => void;
}

export const LibraryFormModal: React.FC<LibraryFormModalProps> = ({
  open, item, categories, units, direct, canParse, onClose, onSaved,
}) => {
  const [form] = Form.useForm<FormValues>();
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [dockError, setDockError] = useState<DockError | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateInfo | null>(null);
  const [titleHighlight, setTitleHighlight] = useState(false);

  // Lượt đọc tệp hiện hành: đổi tệp hoặc đóng/mở form thì bỏ kết quả đọc cũ (đọc bản scan có thể mất cả phút)
  const parseRun = useRef(0);
  const dropzoneRef = useRef<LibraryPdfDropzoneHandle>(null);
  const titleInputRef = useRef<InputRef>(null);
  const titleHighlightTimer = useRef<number | null>(null);

  const unitTree = useMemo(() => buildUnitTree(units), [units]);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [useAutoCover, setUseAutoCover] = useState(false);

  // Quan sát giá trị để cập nhật xem trước bìa sách sống động & trạng thái sẵn sàng lưu
  const watchedTitle = Form.useWatch('title', form);
  const watchedAuthor = Form.useWatch('author', form);
  const watchedCategoryId = Form.useWatch('category_id', form);

  const selectedCategoryName = useMemo(
    () => categories.find((c) => c.category_id === watchedCategoryId)?.name || item?.category_name || null,
    [categories, watchedCategoryId, item?.category_name],
  );

  // Xem trước ảnh vừa chọn
  useEffect(() => {
    if (!coverFile) { setCoverPreview(null); return undefined; }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  useEffect(() => () => {
    if (titleHighlightTimer.current) window.clearTimeout(titleHighlightTimer.current);
  }, []);

  const isEdit = Boolean(item);

  useEffect(() => {
    parseRun.current += 1;
    setParsing(false);
    setParseError(null);
    if (!open) return;
    setFile(null);
    setCoverFile(null);
    setUseAutoCover(false);
    setDockError(null);
    setDuplicate(null);
    setTitleHighlight(false);
    form.resetFields();
    if (item) {
      form.setFieldsValue({
        title: item.title,
        category_id: item.category_id,
        author: item.author || '',
        publisher: item.publisher || '',
        publish_year: item.publish_year ?? null,
        issuing_unit_id: item.issuing_unit_id || undefined,
        summary: item.summary || '',
      });
    }
  }, [open, item, form]);

  const focusTitleField = () => {
    form.scrollToField('title', { behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      titleInputRef.current?.focus({ cursor: 'all' });
    }, 120);
    setTitleHighlight(false);
    if (titleHighlightTimer.current) window.clearTimeout(titleHighlightTimer.current);
    window.requestAnimationFrame(() => {
      setTitleHighlight(true);
      titleHighlightTimer.current = window.setTimeout(() => setTitleHighlight(false), 1100);
    });
  };

  const handleFileAccepted = (picked: File) => {
    parseRun.current += 1;
    setParsing(false);
    setParseError(null);
    setDockError(null);
    setDuplicate(null);
    setFile(picked);
    if (!isEdit && !form.getFieldValue('title')) {
      form.setFieldValue('title', picked.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' '));
    }
  };

  const handleFileClear = () => {
    parseRun.current += 1;
    setParsing(false);
    setParseError(null);
    setDuplicate(null);
    setFile(null);
  };

  const pickCover = (picked: File) => {
    setDockError(null);
    if (!COVER_TYPES.includes(picked.type)) {
      setDockError({ message: 'Ảnh bìa phải là định dạng JPG, PNG hoặc WebP.', kind: 'general' });
    } else if (picked.size > MAX_COVER_BYTES) {
      setDockError({ message: `Ảnh bìa ${formatFileSize(picked.size)} vượt giới hạn 5 MB.`, kind: 'general' });
    } else {
      setCoverFile(picked);
      setUseAutoCover(false);
    }
    return false;
  };

  // Gợi ý từ nội dung PDF; chỉ điền vào ô còn trống để không ghi đè điều người dùng đã nhập
  const autofill = async () => {
    if (!file) return;
    const run = ++parseRun.current;
    setParsing(true);
    setParseError(null);
    setDockError(null);
    try {
      const res = await libraryService.parse(file);
      if (run !== parseRun.current) return;
      const p = res?.parsed;
      if (!p) throw new Error(res?.error || 'Không đọc được nội dung tệp.');
      const current = form.getFieldsValue();
      const next: Partial<FormValues> = {};
      const fromFileName = file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ');
      if (p.title && (!current.title || current.title === fromFileName)) next.title = p.title;
      if (p.signer && !current.author) next.author = p.signer;
      if (p.issued_date && !current.publish_year) {
        const year = Number(String(p.issued_date).match(/(19|20)\d{2}/)?.[0]);
        if (year) next.publish_year = year;
      }
      if (p.issuer_unit_id && !current.issuing_unit_id && units.some((u) => u.unit_id === p.issuer_unit_id)) {
        next.issuing_unit_id = p.issuer_unit_id;
      }
      form.setFieldsValue(next);
      const filled = Object.keys(next).length;
      if (filled) toast.info(`Đã điền gợi ý ${filled} trường. Đồng chí kiểm tra lại trước khi lưu.`);
      else toast.info('Không tìm thấy thông tin mới để điền thêm.');
    } catch (err: any) {
      if (run !== parseRun.current) return;
      const reason = err?.message || 'Không phân tích được tệp PDF.';
      setParseError(`Không trích xuất tự động được (${reason})`);
      setDockError({
        message: `Không điền tự động được: ${reason}. Đồng chí vẫn có thể nhập tay và lưu bình thường.`,
        kind: 'general',
      });
    } finally {
      if (run === parseRun.current) setParsing(false);
    }
  };

  const submit = async (force = false) => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch (errInfo: any) {
      const firstField = errInfo?.errorFields?.[0];
      const fieldName = firstField?.name?.[0] as keyof FormValues | undefined;
      const firstMsg = firstField?.errors?.[0] || 'Vui lòng điền đầy đủ thông tin bắt buộc.';
      if (fieldName) {
        form.scrollToField(fieldName, { behavior: 'smooth', block: 'center' });
        if (fieldName === 'title') focusTitleField();
      }
      setDockError({ message: firstMsg, kind: 'validation', fieldName });
      return;
    }

    if (!isEdit && !file) {
      setDockError({ message: 'Đồng chí vui lòng chọn tệp PDF trước khi lưu vào thư viện.', kind: 'missing-file' });
      return;
    }

    const data = new FormData();
    // Gửi cả giá trị rỗng để người dùng xóa được ô tùy chọn khi sửa
    (['title', 'category_id', 'author', 'publisher', 'publish_year', 'issuing_unit_id', 'summary'] as const)
      .forEach((key) => data.append(key, values[key] === undefined || values[key] === null ? '' : String(values[key])));
    if (values.note) data.append('note', values.note);
    if (force) data.append('force_upload', '1');
    if (file) data.append('file', file);
    if (coverFile) data.append('cover', coverFile);
    else if (useAutoCover) data.append('cover_auto', '1');

    setSaving(true);
    setDockError(null);
    setDuplicate(null);
    try {
      const res = item ? await libraryService.update(item.file_id, data) : await libraryService.create(data);
      onSaved(res);
    } catch (err: any) {
      if (err.data?.code === 'DUPLICATE_FILE') {
        const ex = err.data.existing;
        setDuplicate({
          message: ex?.is_pending
            ? `Tài liệu "${ex.title}" đang trong hàng chờ. Xác nhận muốn đăng tải?`
            : ex
              ? `Tệp PDF này đã tồn tại trong thư viện với tên "${ex.title}".`
              : 'Tệp PDF này đã có trong hệ thống.',
          pending: Boolean(ex?.is_pending),
          existingTitle: ex?.title,
          existingCode: ex?.document_code,
        });
      } else {
        setDockError({ message: err.message || 'Không lưu được tài liệu.', kind: 'general' });
      }
    } finally {
      setSaving(false);
    }
  };

  const modalTitle = !isEdit
    ? 'Đăng tải tài liệu thư viện'
    : direct
      ? 'Chỉnh sửa tài liệu thư viện'
      : 'Đề xuất chỉnh sửa tài liệu';
  const okText = direct ? (isEdit ? 'Lưu thay đổi' : 'Lưu vào thư viện') : 'Gửi chờ duyệt';

  const hasReadyFields = Boolean((watchedTitle || '').trim() && watchedCategoryId && (isEdit || file));
  const categoryOptions = useMemo(
    () => categories
      .filter((c) => c.active || c.category_id === item?.category_id)
      .map((c) => ({ value: c.category_id, label: c.name })),
    [categories, item?.category_id],
  );

  const coverUrl = coverPreview || (item && !useAutoCover ? libraryService.coverUrl(item.file_id, item.cover_version) : null);
  const existingSizeNum = Number(item?.file_size || 0);

  return (
    <Modal
      open={open}
      width={940}
      centered
      footer={null}
      closable={false}
      onCancel={() => !saving && onClose()}
      mask={{ closable: false }}
      destroyOnHidden
      rootClassName="qk7-lib-form-modal"
      styles={{
        container: { padding: 0, overflow: 'hidden', borderRadius: 22 },
        body: { padding: 0 },
      }}
    >
      {/* ─── Header cố định ─────────────────────────────────────────────── */}
      <div data-tour="libform-head" className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-white/[0.08] bg-gradient-to-r from-emerald-50/75 via-white to-white dark:from-emerald-950/35 dark:via-[#111827] dark:to-[#111827]">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center text-white shadow-md ${
              isEdit
                ? 'bg-gradient-to-br from-[#14532d] via-[#166534] to-[#15803d] ring-2 ring-amber-400/50 dark:ring-amber-400/35'
                : 'bg-gradient-to-br from-[#166534] to-[#10b981]'
            }`}
          >
            {isEdit ? <FilePenLine className="w-5 h-5" /> : <BookPlus className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-[17px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-snug m-0">
                {modalTitle}
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100/90 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25">
                {direct ? 'Lưu trực tiếp' : 'Chờ phê duyệt'}
              </span>
              {isEdit && item?.document_code && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-amber-100/80 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25">
                  Mã: {item.document_code}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-3 flex-wrap text-xs text-slate-500 dark:text-slate-400">
              {isEdit && item ? (
                <>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <FileText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    {item.page_count ? `${item.page_count} trang` : 'PDF'}
                    {existingSizeNum > 0 ? ` · ${formatFileSize(existingSizeNum)}` : ''}
                  </span>
                  {typeof item.view_count === 'number' && (
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Eye className="w-3.5 h-3.5 text-slate-400" />
                      {item.view_count} lượt đọc
                    </span>
                  )}
                  <span className="hidden sm:inline">Cập nhật biên mục hoặc thay thế tệp PDF / ảnh bìa</span>
                </>
              ) : (
                <span>Tải lên tệp PDF công khai, tự động trích xuất biên mục và lưu vào kho Thư viện số</span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => !saving && onClose()}
          aria-label="Đóng cửa sổ"
          className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-40"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* ─── Thân cửa sổ 2 cột cân đối (giảm tối đa thao tác cuộn) ──────── */}
      <div className="qk7-lib-scroll max-h-[min(74vh,640px)] overflow-y-auto">
        <div className="grid grid-cols-1 md:grid-cols-[336px_1fr] lg:grid-cols-[364px_1fr]">
          {/* Cột Trái: Quy định bảo mật + Lucian #032 Dropzone + Xem trước ảnh bìa */}
          <div className="p-5 sm:p-6 bg-slate-50/85 dark:bg-slate-900/55 border-b md:border-b-0 md:border-r border-slate-200/80 dark:border-white/[0.07] space-y-4">
            {/* Quy định bảo mật gọn gàng */}
            <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-amber-900 dark:text-amber-200">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <p className="text-[11.5px] leading-relaxed m-0 font-medium">
                <strong>Thư viện công khai:</strong> Không đăng tài liệu Mật, Tối mật, Tuyệt mật hoặc lưu hành nội bộ.
              </p>
            </div>

            {!direct && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-sky-50/90 dark:bg-sky-500/10 border border-sky-200/75 dark:border-sky-500/25 text-sky-900 dark:text-sky-200 text-[11.5px] leading-relaxed">
                <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
                <span>Thay đổi sẽ áp dụng sau khi Chỉ huy hoặc Quản trị viên phê duyệt.</span>
              </div>
            )}

            {/* Vùng tải tệp PDF — Lucian UX/UI Prompt #032 */}
            <div data-tour="libform-file">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  1. Tệp tài liệu PDF {!isEdit && <span className="text-red-500">*</span>}
                </span>
                {isEdit && (
                  <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                    Tùy chọn thay thế
                  </span>
                )}
              </div>

              <LibraryPdfDropzone
                ref={dropzoneRef}
                file={file}
                isEdit={isEdit}
                existingFileName={item?.original_name}
                existingFileSize={item?.file_size}
                existingPageCount={item?.page_count}
                parsing={parsing}
                parseError={parseError}
                saving={saving}
                duplicateTitle={duplicate?.existingTitle || (duplicate ? 'tài liệu đã có' : null)}
                hasMissingError={dockError?.kind === 'missing-file'}
                disabled={saving}
                onFileAccepted={handleFileAccepted}
                onFileClear={handleFileClear}
                onRetryParse={canParse ? autofill : undefined}
                onValidationError={(msg) => setDockError({ message: msg, kind: 'general' })}
              />

              {file && canParse && (
                <button
                  type="button"
                  onClick={autofill}
                  disabled={parsing || saving}
                  className="mt-2.5 w-full min-h-[38px] px-3.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border border-emerald-600/35 bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {parsing ? 'Đang trích xuất thông tin… (vẫn lưu được)' : 'Điền gợi ý tự động từ nội dung PDF'}
                </button>
              )}
            </div>

            {/* Vùng ảnh bìa với khung xem trước gáy sách trực tiếp */}
            <div data-tour="libform-cover">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  2. Ảnh bìa sách
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Tự cắt trang 1 nếu trống
                </span>
              </div>

              <div className="rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-slate-900/80 p-3 flex items-center gap-3.5 shadow-xs">
                <div className="relative w-[74px] h-[104px] shrink-0 rounded-r-md rounded-l-[3px] overflow-hidden shadow-[3px_3px_0_-1px_#f1f5f9,4px_4px_0_0_rgba(15,23,42,0.12),0_10px_18px_-8px_rgba(15,23,42,0.35)] dark:shadow-[3px_3px_0_-1px_#1e293b,4px_4px_0_0_rgba(255,255,255,0.08),0_12px_20px_-8px_rgba(0,0,0,0.6)]">
                  <LibraryCover
                    url={coverUrl}
                    alt="Xem trước ảnh bìa"
                    title={(watchedTitle || '').trim() || undefined}
                    author={(watchedAuthor || '').trim() || undefined}
                    categoryName={selectedCategoryName}
                    className="w-full h-full !rounded-none !border-0"
                  />
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 w-2.5"
                    style={{
                      background:
                        'linear-gradient(to right, rgba(15,23,42,0.24) 0%, rgba(255,255,255,0.22) 40%, transparent 100%)',
                    }}
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Upload
                      accept=".jpg,.jpeg,.png,.webp"
                      multiple={false}
                      showUploadList={false}
                      beforeUpload={pickCover}
                      disabled={saving}
                    >
                      <button
                        type="button"
                        disabled={saving}
                        className="qk7-ipad-touch-btn inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-bold border border-slate-200 dark:border-white/[0.12] bg-slate-50 hover:bg-emerald-50 hover:border-emerald-400/60 hover:text-emerald-800 dark:bg-white/[0.04] dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        {coverFile ? 'Đổi ảnh bìa' : 'Chọn ảnh bìa'}
                      </button>
                    </Upload>

                    {coverFile && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setCoverFile(null)}
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Bỏ ảnh
                      </button>
                    )}
                  </div>

                  {item?.cover_custom && !coverFile && (
                    <Checkbox
                      checked={useAutoCover}
                      onChange={(e) => setUseAutoCover(e.target.checked)}
                      className="!text-xs"
                    >
                      <span className="text-xs text-slate-600 dark:text-slate-300">Dùng lại bìa trang 1</span>
                    </Checkbox>
                  )}

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug m-0 truncate" title={coverFile?.name}>
                    {coverFile
                      ? `${coverFile.name} · ${formatFileSize(coverFile.size)}`
                      : 'JPG, PNG, WebP tối đa 5 MB'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Cột Phải: Biểu mẫu biên mục chi tiết */}
          <div data-tour="libform-info" className="p-5 sm:p-6 bg-white dark:bg-[#111827]">
            <div className="flex items-center gap-2 mb-3.5">
              <BookOpen className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Thông tin biên mục tài liệu
              </span>
            </div>

            <Form
              form={form}
              layout="vertical"
              size="large"
              requiredMark
              disabled={saving}
              onValuesChange={() => {
                if (dockError?.kind === 'validation') setDockError(null);
              }}
            >
              <Form.Item
                name="title"
                label="Tên tài liệu"
                className={titleHighlight ? 'qk7-lib-title-highlight' : undefined}
                rules={[{ required: true, whitespace: true, message: 'Vui lòng nhập tên tài liệu' }]}
              >
                <Input
                  ref={titleInputRef}
                  maxLength={500}
                  placeholder="Nhập đầy đủ tên sách, giáo trình hoặc tài liệu nghiên cứu..."
                />
              </Form.Item>

              <div className="grid grid-cols-1 sm:grid-cols-[1fr_168px] gap-x-3.5">
                <Form.Item
                  name="category_id"
                  label="Thể loại"
                  rules={[{ required: true, message: 'Vui lòng chọn thể loại tài liệu' }]}
                >
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder="Chọn thể loại"
                    options={categoryOptions}
                  />
                </Form.Item>

                {/* Mã do máy chủ cấp theo thứ tự, không nhập tay (không gắn name để không gửi đi) */}
                <Form.Item label="Mã tài liệu">
                  <Input
                    value={item?.document_code || ''}
                    placeholder={isEdit ? 'Chưa có mã' : 'Tự cấp khi lưu'}
                    disabled
                    className="!font-semibold tabular-nums"
                  />
                </Form.Item>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3.5">
                <Form.Item name="author" label="Tác giả / Chủ biên">
                  <Input maxLength={100} placeholder="VD: Ban biên soạn Khoa Quân sự..." />
                </Form.Item>
                <Form.Item name="publisher" label="Nhà xuất bản / Nơi biên soạn">
                  <Input maxLength={200} placeholder="VD: NXB Quân đội nhân dân..." />
                </Form.Item>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[152px_1fr] gap-x-3.5">
                <Form.Item
                  name="publish_year"
                  label="Năm xuất bản"
                  rules={[
                    {
                      validator: (_, val) => {
                        if (val === undefined || val === null || val === '') return Promise.resolve();
                        const currentYear = new Date().getFullYear();
                        if (Number(val) > currentYear) {
                          return Promise.reject(new Error(`Không được lớn hơn năm ${currentYear}`));
                        }
                        if (Number(val) < 1900) {
                          return Promise.reject(new Error('Năm hợp lệ từ 1900 trở lên'));
                        }
                        return Promise.resolve();
                      },
                    },
                  ]}
                >
                  <LibraryYearDrumPicker placeholder="Chọn năm" />
                </Form.Item>

                <Form.Item name="issuing_unit_id" label="Đơn vị quản lý">
                  <TreeSelect
                    allowClear
                    showSearch={{ treeNodeFilterProp: 'name' }}
                    placeholder="Chọn đơn vị quản lý"
                    treeData={unitTree as any}
                    styles={{ popup: { root: { maxHeight: 340, overflow: 'auto' } } }}
                  />
                </Form.Item>
              </div>

              <Form.Item name="summary" label="Tóm tắt nội dung" className={direct ? '!mb-4' : '!mb-5'}>
                <Input.TextArea
                  rows={3}
                  maxLength={4000}
                  showCount
                  placeholder="Tóm tắt nội dung cốt lõi, chuyên đề hoặc đối tượng học viên tham khảo..."
                  className="!resize-none"
                />
              </Form.Item>

              {!direct && (
                <Form.Item name="note" label="Ghi chú gửi người duyệt" className="!mt-2 !mb-1">
                  <Input.TextArea
                    rows={2}
                    maxLength={500}
                    placeholder="Nêu ngắn gọn lý do đăng tải hoặc nội dung vừa chỉnh sửa..."
                    className="!resize-none"
                  />
                </Form.Item>
              )}
            </Form>
          </div>
        </div>
      </div>

      {/* ─── Thanh Footer cố định + Khay cảnh báo Trùng / Lỗi ngay tầm mắt ── */}
      <div className="border-t border-slate-200/80 dark:border-white/[0.08] bg-slate-50/90 dark:bg-slate-900/85 px-5 sm:px-6 py-3.5 space-y-3">
        {/* Khay xử lý trùng tài liệu ngay tại nút xác nhận — KHÔNG cần cuộn lên xuống */}
        {duplicate && (
          <div
            role="alert"
            className="qk7-lib-dock-enter flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300/90 dark:border-amber-500/40 shadow-xs"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center bg-amber-500/15 text-amber-700 dark:text-amber-300 mt-0.5">
                <AlertTriangle className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-extrabold text-amber-950 dark:text-amber-100">
                    {duplicate.pending ? 'Tài liệu đang trong hàng chờ duyệt' : 'Phát hiện tài liệu trùng nội dung'}
                  </span>
                  {duplicate.existingCode && (
                    <span className="px-1.5 py-0.5 rounded-md text-[10.5px] font-bold tabular-nums bg-amber-200/75 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200">
                      {duplicate.existingCode}
                    </span>
                  )}
                </div>
                <p className="text-xs text-amber-900/90 dark:text-amber-200/90 m-0 mt-0.5 leading-snug break-words">
                  {duplicate.message}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 flex-wrap sm:flex-nowrap">
              <button
                type="button"
                disabled={saving}
                onClick={() => dropzoneRef.current?.openPicker()}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-bold border border-amber-400/70 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Đổi tệp
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={focusTitleField}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-bold border border-amber-400/70 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 transition-colors cursor-pointer disabled:opacity-50"
              >
                Sửa tên
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => submit(true)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-extrabold bg-amber-600 hover:bg-amber-700 text-white shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
                Vẫn đăng bản mới
              </button>
            </div>
          </div>
        )}

        {/* Khay báo lỗi / thiếu thông tin ngay tại nút xác nhận */}
        {dockError && (
          <div
            role="alert"
            className="qk7-lib-dock-enter flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/45 border border-rose-300/85 dark:border-rose-500/35 text-rose-900 dark:text-rose-200"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span className="text-xs font-semibold leading-snug break-words">{dockError.message}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {dockError.kind === 'missing-file' && (
                <button
                  type="button"
                  onClick={() => dropzoneRef.current?.openPicker()}
                  className="h-7 px-2.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
                >
                  Chọn tệp PDF
                </button>
              )}
              {dockError.kind === 'validation' && dockError.fieldName && (
                <button
                  type="button"
                  onClick={() => {
                    if (dockError.fieldName === 'title') focusTitleField();
                    else form.scrollToField(dockError.fieldName!, { behavior: 'smooth', block: 'center' });
                  }}
                  className="h-7 px-2.5 rounded-lg text-xs font-bold border border-rose-300 dark:border-rose-500/40 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 transition-colors cursor-pointer"
                >
                  Tới ô cần sửa
                </button>
              )}
              <button
                type="button"
                aria-label="Đóng cảnh báo"
                onClick={() => setDockError(null)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-500/20 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Hàng nút thao tác chính */}
        <div data-tour="libform-footer" className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            {hasReadyFields ? (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="font-medium text-emerald-800 dark:text-emerald-300">
                  {isEdit ? 'Sẵn sàng cập nhật thông tin tài liệu' : 'Đủ điều kiện lưu vào Thư viện số'}
                </span>
              </>
            ) : (
              <span>Chọn tệp PDF và điền đủ Tên tài liệu, Thể loại để tiếp tục.</span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => !saving && onClose()}
              className="qk7-ipad-touch-btn h-10 px-4 rounded-xl text-sm font-semibold border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => submit(false)}
              className="qk7-ipad-touch-btn inline-flex items-center justify-center gap-2 h-10 px-5 rounded-xl text-sm font-bold text-white bg-[#166534] hover:bg-[#14532d] dark:bg-emerald-600 dark:hover:bg-emerald-500 shadow-sm shadow-emerald-900/20 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isEdit ? (
                <Save className="w-4 h-4" />
              ) : (
                <UploadCloud className="w-4 h-4" />
              )}
              {saving ? 'Đang lưu…' : okText}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default LibraryFormModal;
