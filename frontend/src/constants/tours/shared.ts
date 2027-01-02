/** Đồ dùng chung để viết hướng dẫn cán bộ cho gọn: một bước một dòng khai báo, bước không đúng quyền tự rơi ra */
import { ROUTE_PATHS } from '../../routes/routePaths';
import type { TourOpen, TourPoint, TourStep } from '../../types/tour';

export type Draft = Omit<TourStep, 'chapter'>;
export type Maybe = Draft | false | null | undefined;
type Extra = Partial<Omit<Draft, 'points' | 'targets'>> & { points?: (readonly [string, string] | false)[] };

/** Bộ chọn của mốc data-tour */
export const d = (name: string) => `[data-tour="${name}"]`;

/** Đứng ở một mục của trang Quản trị */
export const adminTab = (tab: string): Partial<Draft> => ({ path: `${ROUTE_PATHS.ADMIN}?tab=${tab}` });

/** Bấm nút `label` trong cụm `actions` để mở biểu mẫu, rời bước thì đóng lại (không lưu gì) */
export const openForm = (actions: string, label: string, form: string, close: string): TourOpen[] => [
  { click: `${d(actions)} button >> ${label}`, until: d(form), close: d(close) },
];

/** `targets` null = thẻ đứng giữa màn hình (bước mở đầu hoặc việc không có chỗ để chỉ) */
export const step = (
  id: string,
  targets: string | string[] | null,
  title: string,
  body: string,
  { points, ...rest }: Extra = {},
): Draft => {
  const list = points
    ?.filter((p): p is readonly [string, string] => Boolean(p))
    .map(([term, text]): TourPoint => ({ term, text }));
  return {
    id,
    title,
    body,
    targets: targets === null ? undefined : ([] as string[]).concat(targets),
    points: list?.length ? list : undefined,
    ...rest,
  };
};

/** Các bước cùng chương; `base` là trang hay khung cần mở dùng chung cho cả chương */
export const chapter = (name: string, base: Partial<Draft>, ...steps: Maybe[]): TourStep[] =>
  steps.filter((s): s is Draft => Boolean(s)).map((s) => ({ ...base, ...s, chapter: name }));

export const part = (name: string, ...groups: TourStep[][]): TourStep[] =>
  groups.flat().map((s) => ({ ...s, part: name }));

/** Ghép các mảnh còn lại thành câu liệt kê: "a, b và c" */
export const joinVi = (items: (string | false | null | undefined)[]) => {
  const list = items.filter((v): v is string => Boolean(v));
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} và ${list[list.length - 1]}` : list.join('');
};
