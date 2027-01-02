import { useApprovalContext } from '../contexts/ApprovalContext';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Input, Select, TreeSelect } from 'antd';
import { BookOpenCheck, Clock, Library, Plus, RotateCw, Search, Trash2 } from 'lucide-react';
import { Header } from '../components/common/Header';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { PaginationBar } from '../components/common/PaginationBar';
import { TourButton } from '../components/common/TourButton';
import { SegmentedTabs } from '../components/common/SegmentedTabs';
import { GridListToggle, useGridListMorph } from '../components/common/GridListMorph';
import { toast } from '../components/common/Toast';
import { PendingProposalsModal, PendingProposalItem } from '../components/document-desk/PendingProposalsModal';
import { LibraryTable } from '../components/library/LibraryTable';
import { LibraryShelfGrid, LibraryContinueStrip, LibraryCategoryShelf } from '../components/library/LibraryShelfGrid';
import { LibraryBookDetailModal } from '../components/library/LibraryBookDetailModal';
import { LibraryBookReader } from '../components/library/LibraryBookReader';
import { LibraryFormModal } from '../components/library/LibraryFormModal';
import { READING_SAVED_EVENT } from '../hooks/useLibraryReading';
import { ROUTE_PATHS } from '../routes/routePaths';
import { libraryService, LIBRARY_ENGAGEMENT_EVENT, type LibraryEngagementDetail } from '../services/libraryService';
import { documentsApi } from '../services/documentsApi';
import { dashboardApi } from '../services/dashboardApi';
import { approvalService } from '../services/approvalService';
import { useAuth } from '../hooks/useAuth';
import { useDeviceMode } from '../hooks/useDeviceMode';
import { useDebounce } from '../hooks/useDebounce';
import { isUserAdmin } from '../contexts/AuthContext';
import { buildUnitTree } from '../utils/unitTree';
import { isApprovalRequired } from '../utils/approvalUtils';
import type { MetaData } from '../types';
import type { LibraryCategory, LibraryItem, LibraryReadingItem, LibrarySaveResponse, LibrarySort, LibraryStats } from '../types/library';

const PAGE_SIZE = 30;
const DISPLAY_MODE_KEY = 'qk7_lib_display_mode';
const VALID_LIBRARY_SORTS: ReadonlyArray<LibrarySort> = ['newest', 'most_viewed', 'most_favorited', 'title_asc'];
const isLibraryProposal = (p: { file_id?: string }) => /^LIB-/i.test(p.file_id || '');

type View = 'items' | 'trash';
type DisplayMode = 'shelf' | 'table';
type Confirm =
  | { kind: 'delete' | 'purge'; item: LibraryItem }
  | { kind: 'empty' }
  | null;

export const LibraryPage: React.FC = () => {
  const { user, hasPermission } = useAuth();
  const { deviceMode } = useDeviceMode();
  const touch = deviceMode === 'ipad';
  const isGuest = !user || user.user_id === 'GUEST';
  const roles = user?.roles || [];
  const isAdmin = !isGuest && (isUserAdmin(user) || roles.includes('ROL-01'));
  const isCommander = !isGuest && roles.includes('ROL-02');
  const direct = isAdmin || isCommander;
  const can = (code: string) => !isGuest && (isAdmin || hasPermission(code));

  const [view, setView] = useState<View>('items');
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => {
    try {
      return localStorage.getItem(DISPLAY_MODE_KEY) === 'table' ? 'table' : 'shelf';
    } catch {
      return 'shelf';
    }
  });
  const [meta, setMeta] = useState<MetaData>({ types: [], units: [], levels: [] });
  const [categories, setCategories] = useState<LibraryCategory[]>([]);

  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const q = useDebounce(search, 400);
  const [category, setCategory] = useState<string | undefined>(() => searchParams.get('category') || undefined);
  const [unit, setUnit] = useState<string>();
  const [year, setYear] = useState<number>();
  const [sort, setSort] = useState<LibrarySort>(() => {
    const raw = searchParams.get('sort') as LibrarySort | null;
    return raw && VALID_LIBRARY_SORTS.includes(raw) ? raw : 'newest';
  });
  const [favoriteOnly, setFavoriteOnly] = useState<boolean>(false);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [readingList, setReadingList] = useState<LibraryReadingItem[]>([]);
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [loadedPage, setLoadedPage] = useState(1);
  const filterContextKey = `${category || ''}:${favoriteOnly ? '1' : '0'}:${sort}:${unit || ''}:${year || ''}:${q.trim()}`;
  const [shelfFilterKey, setShelfFilterKey] = useState(filterContextKey);
  const loadedFilterKeyRef = useRef(filterContextKey);
  const loadedPageRef = useRef(1);
  loadedPageRef.current = loadedPage;
  const hasItemsRef = useRef(false);

  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [trashItems, setTrashItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [hasLoadedTrashOnce, setHasLoadedTrashOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const [detailBook, setDetailBook] = useState<LibraryItem | null>(null);
  const [readerState, setReaderState] = useState<{ item: LibraryItem; initialPage?: number } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [proposalsOpen, setProposalsOpen] = useState(false);
  const [proposals, setProposals] = useState<PendingProposalItem[]>([]);
  const [ownerWaiting, setOwnerWaiting] = useState(0);
  const requestCount = useApprovalContext().moduleCounts.library || 0;

  const unitTree = useMemo(() => buildUnitTree(meta.units), [meta.units]);
  const readingByFileId = useMemo(
    () => new Map(readingList.map((entry) => [entry.file_id, entry])),
    [readingList]
  );
  const canApprove = !isGuest && (direct || hasPermission('APPROVAL_VALIDATE'));

  const { stageRef: morphStageRef, captureBeforeMorph } = useGridListMorph<HTMLDivElement>(displayMode === 'table');

  const changeDisplayMode = (mode: DisplayMode) => {
    if (mode !== displayMode) captureBeforeMorph();
    setDisplayMode(mode);
    try {
      localStorage.setItem(DISPLAY_MODE_KEY, mode);
    } catch {}
  };

  const loadReading = useCallback(async () => {
    if (isGuest) {
      setReadingList([]);
      return;
    }
    try {
      const res = await libraryService.readingList();
      setReadingList(res.items || []);
    } catch {
      setReadingList([]);
    }
  }, [isGuest]);

  const loadCategories = useCallback(async () => {
    try {
      const res = await libraryService.categories();
      setCategories(res.items || []);
    } catch (err: any) {
      setLoadError(err.message);
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      setStats(await libraryService.stats());
    } catch (err) {
      console.error('[library stats]', err);
    }
  }, []);

  // Danh sách đề xuất đi chung đường với văn bản số: máy chủ đòi DOC_VIEW
  const canReadProposals = can('DOC_VIEW');
  const loadProposals = useCallback(async () => {
    if (isGuest) return;
    try {
      if (canReadProposals) {
        const res = await documentsApi.getPendingProposals();
        setProposals((res.items || []).filter(isLibraryProposal));
      }
    } catch (err) {
      console.error('[library proposals]', err);
    }
    try {
      const owner = await approvalService.awaitingOwner();
      setOwnerWaiting((owner.items || []).filter(isLibraryProposal).length);
    } catch {
      setOwnerWaiting(0);
    }
  }, [isGuest, canReadProposals]);

  const loadItems = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      if (view === 'trash') {
        const res = await libraryService.trash();
        if (request !== requestRef.current) return;
        setTrashItems(res.items || []);
        setHasLoadedTrashOnce(true);
      } else {
        // Chỉ kích hoạt nhịp rời đi của chuyển trang (#043) khi bấm qua lại số trang trên cùng 1 bộ lọc;
        // nếu đổi thể loại / bộ lọc thì nhường hoàn toàn cho hiệu ứng lọc & sắp xếp lại (#292).
        const isPurePageSwitching =
          hasItemsRef.current &&
          loadedPageRef.current !== page &&
          loadedFilterKeyRef.current === filterContextKey;
        const reducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const exitBeatPromise =
          isPurePageSwitching && !reducedMotion
            ? new Promise<void>((resolve) => window.setTimeout(resolve, 185))
            : Promise.resolve();

        const [res] = await Promise.all([
          libraryService.list({
            q: q.trim() || undefined,
            category,
            unit,
            include_children: unit ? 1 : undefined,
            year,
            sort,
            favorite_only: favoriteOnly ? 1 : undefined,
            page,
            page_size: PAGE_SIZE,
          }),
          exitBeatPromise,
        ]);
        if (request !== requestRef.current) return;
        // Vừa xóa dòng cuối của trang cuối → lùi về trang trước
        if (!res.items.length && res.total > 0 && page > 1) {
          setPage(Math.ceil(res.total / PAGE_SIZE));
          return;
        }
        hasItemsRef.current = (res.items || []).length > 0;
        loadedFilterKeyRef.current = filterContextKey;
        setItems(res.items || []);
        setTotal(res.total || 0);
        setLoadedPage(page);
        setShelfFilterKey(filterContextKey);
        setHasLoadedOnce(true);
      }
    } catch (err: any) {
      if (request !== requestRef.current) return;
      setItems([]);
      setTotal(0);
      setTrashItems([]);
      setLoadError(err.message);
      if (view === 'trash') setHasLoadedTrashOnce(true);
      else setHasLoadedOnce(true);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [view, q, category, unit, year, sort, favoriteOnly, page]);

  const sortRef = useRef<LibrarySort>(sort);
  sortRef.current = sort;
  const totalRef = useRef<number>(total);
  totalRef.current = total;
  const loadItemsRef = useRef(loadItems);
  loadItemsRef.current = loadItems;

  useEffect(() => {
    dashboardApi.getMeta().then(setMeta).catch((err) => console.error('[library meta]', err));
    loadCategories();
    loadProposals();
    loadStats();
    loadReading();
    const onReadingSaved = () => {
      loadStats();
      loadReading();
    };
    const onEngagementChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<LibraryEngagementDetail>).detail;
      if (!detail?.file_id) return;
      const patch = (it: LibraryItem): LibraryItem => {
        if (it.file_id !== detail.file_id) return it;
        return {
          ...it,
          ...(detail.view_count !== undefined ? { view_count: detail.view_count } : {}),
          ...(detail.favorited !== undefined ? { is_favorited: detail.favorited } : {}),
          ...(detail.favorite_count !== undefined ? { favorite_count: detail.favorite_count } : {}),
          ...(detail.bookmark_count !== undefined ? { bookmark_count: detail.bookmark_count } : {}),
        };
      };
      const curSort = sortRef.current;
      const shouldReorderViewed = curSort === 'most_viewed' && detail.view_count !== undefined;
      const shouldReorderFav = curSort === 'most_favorited' && detail.favorite_count !== undefined;

      setItems((prev) => {
        const next = prev.map(patch);
        if (shouldReorderViewed) {
          return [...next].sort(
            (a, b) =>
              (b.view_count ?? 0) - (a.view_count ?? 0) ||
              (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
          );
        }
        if (shouldReorderFav) {
          return [...next].sort(
            (a, b) =>
              (b.favorite_count ?? 0) - (a.favorite_count ?? 0) ||
              (b.view_count ?? 0) - (a.view_count ?? 0) ||
              (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
          );
        }
        return next;
      });
      setDetailBook((prev) => (prev ? patch(prev) : null));
      setReaderState((prev) => (prev ? { ...prev, item: patch(prev.item) } : null));
      loadStats();
      if ((shouldReorderViewed || shouldReorderFav) && totalRef.current > PAGE_SIZE) {
        loadItemsRef.current();
      }
    };
    window.addEventListener(READING_SAVED_EVENT, onReadingSaved);
    window.addEventListener(LIBRARY_ENGAGEMENT_EVENT, onEngagementChanged);
    return () => {
      window.removeEventListener(READING_SAVED_EVENT, onReadingSaved);
      window.removeEventListener(LIBRARY_ENGAGEMENT_EVENT, onEngagementChanged);
    };
  }, [user?.user_id, loadCategories, loadProposals, loadStats, loadReading]);

  useEffect(() => {
    loadItems();
  }, [loadItems, user?.user_id]);

  // Hỗ trợ mở thẳng chi tiết sách khi điều hướng từ Tổng quan quản trị (?book=LIB-...)
  useEffect(() => {
    const targetBookId = searchParams.get('book');
    if (!targetBookId) return;
    let cancelled = false;
    libraryService
      .get(targetBookId)
      .then((book) => {
        if (!cancelled && book) setDetailBook(book);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          const next = new URLSearchParams(searchParams);
          next.delete('book');
          setSearchParams(next, { replace: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [searchParams, setSearchParams]);

  const refresh = async () => {
    await Promise.all([loadItems(), loadCategories(), loadProposals(), loadStats(), loadReading()]);
  };

  const hasFilters = Boolean(search || category || unit || year || favoriteOnly || sort !== 'newest');
  const clearFilters = () => {
    setSearch('');
    setCategory(undefined);
    setUnit(undefined);
    setYear(undefined);
    setSort('newest');
    setFavoriteOnly(false);
    setPage(1);
    if (searchParams.toString()) setSearchParams({}, { replace: true });
  };

  const handleToggleFavorite = async (item: LibraryItem) => {
    if (isGuest) {
      toast.info('Vui lòng đăng nhập để lưu tài liệu vào danh sách yêu thích.');
      return;
    }
    try {
      const res = await libraryService.toggleFavorite(item.file_id);
      if (favoriteOnly && !res.favorited) {
        loadItems();
      }
    } catch (err: any) {
      toast.error(err?.message || 'Không cập nhật được trạng thái yêu thích');
    }
  };

  const onSaved = async (res: LibrarySaveResponse) => {
    setFormOpen(false);
    setEditing(null);
    if (res.pending_approval) toast.info(res.message || 'Đã gửi chờ duyệt.', { title: 'CHỜ PHÊ DUYỆT', duration: 6000 });
    else if (!isApprovalRequired(res)) toast.success('Đã lưu tài liệu thư viện.');
    await refresh();
  };

  const download = async (item: LibraryItem, signal?: AbortSignal) => {
    const name = (item.original_name || `${item.document_code || item.file_id}.pdf`).replace(/[\/\\?%*:|"<>]/g, '_');
    try {
      return await documentsApi.prepareDownload(item.file_id, name, undefined, signal);
    } catch (err: any) {
      if (err?.name !== 'AbortError') toast.error(`Không tải được: ${err.message}`);
      throw err;
    }
  };

  const runAction = async (action: () => Promise<unknown>, done: string) => {
    try {
      const res = await action();
      // Quyền bị khóa bảo vệ: yêu cầu đã chuyển đi chờ duyệt, ApprovalListener tự thông báo
      if (!isApprovalRequired(res)) toast.success(done);
      await refresh();
    } catch (err: any) {
      toast.error(err.message || 'Không thực hiện được');
    }
  };

  const confirmAction = async () => {
    const current = confirm;
    setConfirm(null);
    if (!current) return;
    if (current.kind === 'empty') await runAction(() => libraryService.emptyTrash(), 'Đã dọn thùng rác thư viện.');
    else if (current.kind === 'delete') await runAction(() => libraryService.remove(current.item.file_id), 'Đã đưa tài liệu vào thùng rác.');
    else await runAction(() => libraryService.purge(current.item.file_id), 'Đã xóa vĩnh viễn tài liệu.');
  };

  const openReader = (item: LibraryItem, startPage?: number) => {
    setDetailBook(null);
    setReaderState({ item, initialPage: startPage });
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // Đi từ chuông vào (?duyet=...): mở sẵn hộp duyệt
  const wanted = searchParams.get('duyet');
  useEffect(() => {
    if (wanted) { loadProposals(); setProposalsOpen(true); }
  }, [wanted]);
  const closeProposals = () => {
    setProposalsOpen(false);
    if (!wanted) return;
    const next = new URLSearchParams(searchParams);
    next.delete('duyet');
    setSearchParams(next, { replace: true });
  };
  const pendingCount = proposals.length + ownerWaiting + requestCount;
  const toolbarButton = touch ? '!min-h-[44px]' : '!h-[38px]';

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-white transition-colors duration-200">
      <Header activeNav="library" title="Trường Quân Sự Quân Khu 7" subtitle="Trung tâm dữ liệu số" />

      <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 pb-20 max-w-[1360px] w-full mx-auto space-y-4">
        <div id="tour-library-hero" className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-white/[0.08] border-l-4 border-l-emerald-700 dark:border-l-emerald-500 px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Library className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-tight">
                Thư viện số
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Giáo trình, sách, tạp chí và công trình nghiên cứu của Nhà trường
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <TourButton area="thuvien" />
            {!isGuest && (
              <Button className={toolbarButton} icon={<BookOpenCheck className="w-4 h-4" />} onClick={() => navigate(ROUTE_PATHS.LIBRARY_READING)}>
                Tủ sách cá nhân
              </Button>
            )}
            {!isGuest && (can('LIB_UPLOAD') || can('LIB_EDIT') || canApprove || pendingCount > 0) && (
              <Button className={toolbarButton} icon={<Clock className="w-4 h-4" />} onClick={() => { loadProposals(); setProposalsOpen(true); }}>
                Đề xuất chờ duyệt
                {pendingCount > 0 && <span className="px-1.5 rounded-full bg-amber-600 text-white text-xs font-bold tabular-nums">{pendingCount}</span>}
              </Button>
            )}
            {can('LIB_UPLOAD') && (
              <Button type="primary" className={toolbarButton} icon={<Plus className="w-4 h-4" />} onClick={() => { setEditing(null); setFormOpen(true); }}>
                Đăng tải tài liệu
              </Button>
            )}
          </div>
        </div>

        {view === 'items' && !isGuest && readingList.length > 0 && (
          <LibraryContinueStrip
            items={readingList}
            favoriteCount={stats?.my_favorites ?? null}
            touch={touch}
            onRead={(entry) => openReader(entry, entry.completed ? 1 : entry.last_page)}
            onOpenAll={() => navigate(ROUTE_PATHS.LIBRARY_READING)}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {can('LIB_TRASH_VIEW') ? (
            <SegmentedTabs<View>
              ariaLabel="Chuyển giữa kho thư viện và thùng rác"
              surface="card"
              size={touch ? 'md' : 'sm'}
              value={view}
              onChange={(v) => { setLoading(true); setView(v); }}
              items={[
                { value: 'items', label: 'Kho thư viện', icon: <Library className="w-4 h-4" />, activeTone: 'emerald' },
                { value: 'trash', label: 'Thùng rác', icon: <Trash2 className="w-4 h-4" />, activeTone: 'danger' },
              ]}
            />
          ) : (
            <div />
          )}

          {view === 'items' && (
            <div id="tour-library-display" className="flex items-center gap-2 flex-wrap">
              <GridListToggle<DisplayMode, DisplayMode>
                ariaLabel="Chuyển giao diện kệ sách hoặc danh sách"
                value={displayMode}
                gridValue="shelf"
                listValue="table"
                gridLabel="Kệ sách"
                listLabel="Danh sách"
                showLabels
                touch={touch}
                onChange={changeDisplayMode}
              />
            </div>
          )}
        </div>

        <section className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-white/[0.08] overflow-hidden">
          {view === 'items' ? (
            <div className="p-3 grid grid-cols-1 sm:grid-cols-12 lg:flex lg:flex-nowrap items-center gap-2 border-b border-slate-200 dark:border-white/[0.08]">
              <Input
                allowClear
                className={`tour-library-search sm:col-span-12 lg:!flex-1 lg:!min-w-[220px] ${touch ? '!min-h-[44px]' : ''}`}
                prefix={<Search className="w-4 h-4 text-slate-400" />}
                placeholder="Tìm tên tài liệu, tác giả, mã, nhà xuất bản"
                aria-label="Tìm trong thư viện"
                maxLength={200}
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              />
              <TreeSelect
                allowClear
                showSearch={{ treeNodeFilterProp: 'name' }}
                className={`tour-library-unit w-full sm:col-span-4 lg:!w-[220px] lg:shrink-0 ${touch ? '!min-h-[44px]' : ''}`}
                placeholder="Tất cả đơn vị"
                aria-label="Lọc theo đơn vị quản lý"
                value={unit}
                onChange={(v) => { setUnit(v); setPage(1); }}
                treeData={unitTree as any}
                popupMatchSelectWidth={360}
              />
              <Select
                allowClear
                className={`tour-library-year w-full sm:col-span-3 lg:!w-[135px] lg:shrink-0 ${touch ? '!min-h-[44px]' : ''}`}
                placeholder="Tất cả năm"
                aria-label="Lọc theo năm xuất bản"
                value={year}
                onChange={(v) => { setYear(v); setPage(1); }}
                options={(stats?.by_year || []).filter((y) => y.year !== null).map((y) => ({ value: y.year as number, label: `Năm ${y.year}` }))}
              />
              <Select<LibrarySort>
                className={`tour-library-sort w-full sm:col-span-3 lg:!w-[165px] lg:shrink-0 ${touch ? '!min-h-[44px]' : ''}`}
                aria-label="Sắp xếp tài liệu"
                value={sort}
                onChange={(v) => { setSort(v); setPage(1); }}
                options={[
                  { value: 'newest', label: 'Mới nhất' },
                  { value: 'most_viewed', label: 'Đọc nhiều nhất' },
                  { value: 'most_favorited', label: 'Yêu thích nhất' },
                  { value: 'title_asc', label: 'Tên A → Z' },
                ]}
              />
              <Button className={`w-full sm:col-span-2 lg:w-auto lg:shrink-0 ${toolbarButton}`} icon={<RotateCw className="w-4 h-4" />} onClick={refresh}>Tải lại</Button>
            </div>
          ) : (
            <div className="p-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/[0.08]">
              <span className="text-sm text-slate-600 dark:text-slate-300 tabular-nums">{trashItems.length} tài liệu trong thùng rác</span>
              {can('LIB_PURGE') && (
                <Button danger className={toolbarButton} disabled={!trashItems.length} icon={<Trash2 className="w-4 h-4" />} onClick={() => setConfirm({ kind: 'empty' })}>
                  Dọn thùng rác
                </Button>
              )}
            </div>
          )}

          {view === 'items' && categories.length > 0 && (
            <LibraryCategoryShelf
              categories={categories}
              totalCount={stats?.total ?? total}
              showingCount={total}
              selectedCategory={category}
              favoriteOnly={favoriteOnly}
              favoriteCount={!isGuest ? (stats?.my_favorites ?? null) : null}
              touch={touch}
              onSelect={(v) => { setCategory(v); setPage(1); }}
              onToggleFavoriteOnly={!isGuest ? () => { setFavoriteOnly((v) => !v); setPage(1); } : undefined}
            />
          )}

          {loadError && (
            <div role="alert" className="mx-3 mt-3 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-sm text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
              <span>{loadError}</span>
              <button type="button" onClick={refresh} className="text-xs font-bold underline cursor-pointer shrink-0 min-h-[32px]">Thử lại</button>
            </div>
          )}

          <div id="tour-library-shelf" ref={morphStageRef} className="u308-stage">
            {view === 'items' && displayMode === 'shelf' ? (
              <LibraryShelfGrid
                items={items}
                loading={loading && !hasLoadedOnce}
                fetching={loading && hasLoadedOnce}
                page={loadedPage}
                pendingPage={shelfFilterKey !== filterContextKey ? loadedPage : page}
                transitionKey={shelfFilterKey}
                activeSort={sort}
                touch={touch}
                readingByFileId={readingByFileId}
                emptyTitle={hasFilters ? 'Không có tài liệu khớp bộ lọc' : 'Thư viện chưa có tài liệu'}
                emptyDescription={
                  hasFilters
                    ? 'Thử đổi từ khóa hoặc xóa bớt tiêu chí lọc.'
                    : can('LIB_UPLOAD')
                      ? 'Bấm "Đăng tải tài liệu" để thêm tài liệu đầu tiên.'
                      : 'Chưa có tài liệu nào được đưa vào thư viện.'
                }
                onClearFilters={hasFilters ? clearFilters : undefined}
                onSelect={(item) => setDetailBook(item)}
                onRead={openReader}
                onToggleFavorite={handleToggleFavorite}
                onDownload={download}
                onEdit={can('LIB_EDIT') ? (item) => { setEditing(item); setFormOpen(true); } : undefined}
                onDelete={can('LIB_DELETE') ? (item) => setConfirm({ kind: 'delete', item }) : undefined}
                onUpload={can('LIB_UPLOAD') && !hasFilters && page === 1 ? () => { setEditing(null); setFormOpen(true); } : undefined}
              />
            ) : (
              <LibraryTable
                items={view === 'trash' ? trashItems : items}
                loading={view === 'trash' ? (loading && !hasLoadedTrashOnce) : (loading && !hasLoadedOnce)}
                fetching={view === 'items' && loading && hasLoadedOnce}
                page={view === 'items' ? loadedPage : 1}
                pendingPage={view === 'items' ? (shelfFilterKey !== filterContextKey ? loadedPage : page) : 1}
                transitionKey={view === 'items' ? shelfFilterKey : 'trash'}
                trashMode={view === 'trash'}
                touch={touch}
                emptyTitle={view === 'trash' ? 'Thùng rác trống' : hasFilters ? 'Không có tài liệu khớp bộ lọc' : 'Thư viện chưa có tài liệu'}
                emptyDescription={
                  view === 'trash' ? 'Tài liệu bị xóa hoặc bị từ chối duyệt sẽ nằm ở đây.'
                    : hasFilters ? 'Thử đổi từ khóa hoặc xóa bớt tiêu chí lọc.'
                      : can('LIB_UPLOAD') ? 'Bấm "Đăng tải tài liệu" để thêm tài liệu đầu tiên.'
                        : 'Chưa có tài liệu nào được đưa vào thư viện.'
                }
                onClearFilters={view === 'items' && hasFilters ? clearFilters : undefined}
                onPreview={openReader}
                onToggleFavorite={view === 'items' ? handleToggleFavorite : undefined}
                onDownload={download}
                onEdit={can('LIB_EDIT') ? (item) => { setEditing(item); setFormOpen(true); } : undefined}
                onDelete={can('LIB_DELETE') ? (item) => setConfirm({ kind: 'delete', item }) : undefined}
                onRestore={can('LIB_RESTORE') ? (item) => runAction(() => libraryService.restore(item.file_id), 'Đã khôi phục tài liệu.') : undefined}
                onPurge={can('LIB_PURGE') ? (item) => setConfirm({ kind: 'purge', item }) : undefined}
              />
            )}
          </div>

          {view === 'items' && total > 0 && (
            <div id="tour-library-paging" className="p-3 sm:px-4 border-t border-slate-200 dark:border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span className="tabular-nums font-medium">
                {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} trong {total} tài liệu
              </span>
              {totalPages > 1 && <PaginationBar currentPage={page} totalPages={totalPages} onPageChange={setPage} />}
            </div>
          )}
        </section>
      </main>

      <LibraryFormModal
        open={formOpen}
        item={editing}
        categories={categories}
        units={meta.units}
        direct={direct}
        canParse={can('LIB_PARSE')}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        onSaved={onSaved}
      />

      <LibraryBookDetailModal
        open={Boolean(detailBook)}
        item={detailBook}
        readingProgress={detailBook ? readingByFileId.get(detailBook.file_id) : null}
        touch={touch}
        onClose={() => setDetailBook(null)}
        onRead={openReader}
        onToggleFavorite={handleToggleFavorite}
        onDownload={download}
        onEdit={can('LIB_EDIT') ? (item) => { setEditing(item); setFormOpen(true); } : undefined}
        onDelete={can('LIB_DELETE') ? (item) => setConfirm({ kind: 'delete', item }) : undefined}
      />

      <LibraryBookReader
        open={Boolean(readerState)}
        item={readerState?.item ?? null}
        initialPage={readerState?.initialPage}
        onDownload={download}
        onClose={() => setReaderState(null)}
      />

      <PendingProposalsModal
        open={proposalsOpen}
        module="library"
        proposals={proposals}
        canApprove={canApprove}
        onClose={closeProposals}
        onRefresh={refresh}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.kind === 'delete' ? 'Đưa tài liệu vào thùng rác' : confirm?.kind === 'purge' ? 'Xóa vĩnh viễn tài liệu' : 'Dọn sạch thùng rác thư viện'}
        message={
          confirm?.kind === 'delete' ? `"${confirm.item.title}" sẽ rời khỏi kho thư viện. Đề xuất sửa đang chờ (nếu có) bị hủy. Có thể khôi phục từ thùng rác.`
            : confirm?.kind === 'purge' ? `"${confirm.item.title}" (${confirm.item.file_id}) và tệp PDF sẽ bị xóa hẳn. Không thể khôi phục.`
              : `Xóa hẳn ${trashItems.length} tài liệu cùng tệp PDF. Không thể khôi phục.`
        }
        confirmText={confirm?.kind === 'delete' ? 'Đưa vào thùng rác' : confirm?.kind === 'purge' ? 'Xóa vĩnh viễn' : 'Dọn thùng rác'}
        confirmVariant="danger"
        onConfirm={confirmAction}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
};

export default LibraryPage;
