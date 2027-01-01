import React, { useState, useMemo, useEffect } from 'react';
import {
  Building,
  Building2,
  Shield,
  ShieldCheck,
  Award,
  Flag,
  GraduationCap,
  Landmark,
  Compass,
  ChevronDown,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  Search,
  X,
  Users,
  FolderOpen,
  FolderClosed,
  AlertTriangle,
  Layers,
  HelpCircle,
  Filter,
  BookOpen,
  BookMarked,
  Users2,
  UserCheck,
} from 'lucide-react';
import { Unit } from '../../types';
import { getMilitaryUnitSortWeight } from '../../utils/unitTree';

export type UnitCategory =
  | 'all'
  | 'trung_uong'
  | 'quan_khu'
  | 'su_doan'
  | 'trung_doan'
  | 'tieu_doan'
  | 'dai_doi'
  | 'ban_chi_huy'
  | 'nha_truong'
  | 'trung_tam'
  | 'co_quan'
  | 'khoa'
  | 'bo_mon'
  | 'phong'
  | 'ban'
  | 'to'
  | 'lop'
  | 'phong_ban'
  | 'command_and_div'
  | 'school_and_depts';

export type ConcreteUnitCategory = Exclude<
  UnitCategory,
  'all' | 'command_and_div' | 'school_and_depts'
>;

export interface UnitTreeNode {
  unit: Unit;
  level: number;
  children: UnitTreeNode[];
  parent: Unit | null;
  isOrphan?: boolean;
  directChildCount: number;
  totalDescendants: number;
  category: ConcreteUnitCategory;
}

export interface UnitTreeTableProps {
  units: Unit[];
  onAddRoot: () => void;
  onAddChild: (parentUnit: Unit) => void;
  onEdit: (unit: Unit) => void;
  onDelete: (unit: Unit) => void;
  onToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

// ── Phân loại đơn vị tự động theo Mã & Tên ──
export const getUnitCategory = (unit: Unit): ConcreteUnitCategory => {
  // 0. Ưu tiên cao nhất: Giá trị cấu hình cứng unit_type từ CSDL hoặc Form
  if (unit.unit_type) {
    const t = unit.unit_type.toLowerCase();
    if (
      t === 'trung_uong' ||
      t === 'quan_khu' ||
      t === 'su_doan' ||
      t === 'trung_doan' ||
      t === 'tieu_doan' ||
      t === 'dai_doi' ||
      t === 'ban_chi_huy' ||
      t === 'nha_truong' ||
      t === 'trung_tam' ||
      t === 'co_quan' ||
      t === 'khoa' ||
      t === 'bo_mon' ||
      t === 'phong' ||
      t === 'ban' ||
      t === 'to' ||
      t === 'lop' ||
      t === 'phong_ban'
    ) {
      return t as ConcreteUnitCategory;
    }
  }

  const id = (unit.unit_id || '').toUpperCase();
  const name = (unit.name || '').toLowerCase();

  // 1. Cấp Trung ương / Bộ (Chính phủ, Bộ Quốc phòng, Bộ Tổng Tham mưu, Tổng cục Chính trị, Ban Đảng...)
  if (
    id === 'BQP' ||
    id === 'BTTM' ||
    id === 'TCCT' ||
    id === 'CP' ||
    name.includes('bộ quốc phòng') ||
    name.includes('tổng tham mưu') ||
    (name.includes('chính trị') && name.includes('tổng cục')) ||
    name.includes('chính phủ') ||
    name.includes('trung ương') ||
    name.includes('đảng')
  ) {
    return 'trung_uong';
  }
  // 2. Nhà trường / Viện (Đặt TRƯỚC cấp Quân khu để tránh "Trường Quân sự Quân khu 7" bị xếp nhầm)
  if (id.startsWith('TQS') || name.includes('trường') || name.includes('học viện') || name.includes('viện')) {
    return 'nha_truong';
  }
  // 3. Cấp Quân khu
  if (id === 'QK7' || name.includes('quân khu') || name.includes('bộ tư lệnh')) {
    return 'quan_khu';
  }
  // 4. Sư đoàn
  if (id.startsWith('SD') || name.includes('sư đoàn')) {
    return 'su_doan';
  }
  // 5. Trung đoàn / Lữ đoàn
  if (id.startsWith('TD') || name.includes('trung đoàn') || name.includes('lữ đoàn')) {
    return 'trung_doan';
  }
  // 5.1. Ban Chỉ huy
  if (name.includes('ban chỉ huy') || name.includes('bch') || id.startsWith('BCH-') || id.startsWith('BCH_') || id.startsWith('BCH')) {
    return 'ban_chi_huy';
  }
  // 5.2. Tiểu đoàn
  if (name.includes('tiểu đoàn') || id.startsWith('D-') || id.startsWith('D_') || id.startsWith('TD_')) {
    return 'tieu_doan';
  }
  // 5.3. Đại đội
  if (name.includes('đại đội') || id.startsWith('C-') || id.startsWith('C_')) {
    return 'dai_doi';
  }
  // 5.4. Trung tâm
  if (name.includes('trung tâm') || id.startsWith('TT-') || id.startsWith('TT_') || id.startsWith('TT')) {
    return 'trung_tam';
  }
  // 6. Khoa
  if (name.includes('khoa') || id.startsWith('K-') || id.startsWith('K_')) {
    return 'khoa';
  }
  // 7. Bộ môn
  if (name.includes('bộ môn') || id.startsWith('BM-') || id.startsWith('BM_')) {
    return 'bo_mon';
  }
  // 8. Ban
  if (name.includes('ban') || id.startsWith('B-') || id === 'U-BGH') {
    return 'ban';
  }
  // 9. Phòng
  if (name.includes('phòng') || id.startsWith('P-') || id.startsWith('U-')) {
    return 'phong';
  }
  // 10. Tổ
  if (name.includes('tổ ') || name.startsWith('tổ') || id.startsWith('TO-') || id.startsWith('TO_')) {
    return 'to';
  }
  // 11. Lớp
  if (name.includes('lớp') || id.startsWith('L-') || id.startsWith('L_')) {
    return 'lop';
  }
  // 12. Cơ quan
  if (name.includes('cơ quan')) {
    return 'co_quan';
  }
  return 'phong';
};

// ── Cấu hình hiển thị theo loại đơn vị (Tương thích hoàn hảo Sáng & Tối) ──
export const CATEGORY_CONFIG: Record<
  ConcreteUnitCategory,
  {
    label: string;
    icon: React.ElementType;
    badgeClass: string;
    iconBgClass: string;
  }
> = {
  trung_uong: {
    label: 'Cấp Trung ương / Bộ',
    icon: Landmark,
    badgeClass:
      'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
    iconBgClass:
      'bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  },
  quan_khu: {
    label: 'Cấp Quân khu',
    icon: Award,
    badgeClass:
      'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
    iconBgClass:
      'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30',
  },
  su_doan: {
    label: 'Sư đoàn',
    icon: Shield,
    badgeClass:
      'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
    iconBgClass:
      'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  trung_doan: {
    label: 'Trung đoàn / Lữ đoàn',
    icon: ShieldCheck,
    badgeClass:
      'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-500/10 dark:text-cyan-300 dark:border-cyan-500/30',
    iconBgClass:
      'bg-cyan-100 text-cyan-800 border border-cyan-300 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30',
  },
  tieu_doan: {
    label: 'Tiểu đoàn',
    icon: Shield,
    badgeClass:
      'bg-blue-100 text-blue-900 border-blue-300 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30',
    iconBgClass:
      'bg-blue-100 text-blue-800 border border-blue-300 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
  },
  dai_doi: {
    label: 'Đại đội',
    icon: Flag,
    badgeClass:
      'bg-teal-100 text-teal-900 border-teal-300 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/30',
    iconBgClass:
      'bg-teal-100 text-teal-800 border border-teal-300 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  },
  ban_chi_huy: {
    label: 'Ban Chỉ huy',
    icon: Award,
    badgeClass:
      'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
    iconBgClass:
      'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  nha_truong: {
    label: 'Nhà trường / Viện',
    icon: GraduationCap,
    badgeClass:
      'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
    iconBgClass:
      'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  trung_tam: {
    label: 'Trung tâm',
    icon: Compass,
    badgeClass:
      'bg-teal-100 text-teal-900 border-teal-300 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/30',
    iconBgClass:
      'bg-teal-100 text-teal-800 border border-teal-300 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  },
  co_quan: {
    label: 'Cơ quan',
    icon: Building,
    badgeClass:
      'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
    iconBgClass:
      'bg-sky-100 text-sky-800 border border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  },
  khoa: {
    label: 'Khoa',
    icon: BookOpen,
    badgeClass:
      'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
    iconBgClass:
      'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  bo_mon: {
    label: 'Bộ môn',
    icon: BookMarked,
    badgeClass:
      'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30',
    iconBgClass:
      'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  phong: {
    label: 'Phòng',
    icon: Building2,
    badgeClass:
      'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
    iconBgClass:
      'bg-sky-100 text-sky-800 border border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  },
  ban: {
    label: 'Ban',
    icon: Users,
    badgeClass:
      'bg-teal-100 text-teal-900 border-teal-300 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/30',
    iconBgClass:
      'bg-teal-100 text-teal-800 border border-teal-300 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  },
  to: {
    label: 'Tổ',
    icon: Users2,
    badgeClass:
      'bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-500/10 dark:text-orange-300 dark:border-orange-500/30',
    iconBgClass:
      'bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30',
  },
  lop: {
    label: 'Lớp',
    icon: UserCheck,
    badgeClass:
      'bg-lime-100 text-lime-900 border-lime-300 dark:bg-lime-500/10 dark:text-lime-300 dark:border-lime-500/30',
    iconBgClass:
      'bg-lime-100 text-lime-800 border border-lime-300 dark:bg-lime-500/15 dark:text-lime-300 dark:border-lime-500/30',
  },
  phong_ban: {
    label: 'Phòng / Ban',
    icon: Building2,
    badgeClass:
      'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
    iconBgClass:
      'bg-sky-100 text-sky-800 border border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  },
};

// ── Nhãn mô tả thân thiện của từng bộ lọc phân loại đơn vị ──
export const getCategoryFilterLabel = (cat: UnitCategory): string => {
  switch (cat) {
    case 'trung_uong':
      return 'Cấp Trung ương / Bộ';
    case 'quan_khu':
      return 'Cấp Quân khu';
    case 'su_doan':
      return 'Sư đoàn';
    case 'trung_doan':
      return 'Trung đoàn / Lữ đoàn';
    case 'tieu_doan':
      return 'Tiểu đoàn';
    case 'dai_doi':
      return 'Đại đội';
    case 'ban_chi_huy':
      return 'Ban Chỉ huy';
    case 'nha_truong':
      return 'Nhà trường / Viện';
    case 'trung_tam':
      return 'Trung tâm';
    case 'co_quan':
      return 'Cơ quan';
    case 'khoa':
      return 'Khoa';
    case 'bo_mon':
      return 'Bộ môn';
    case 'phong':
      return 'Phòng';
    case 'ban':
      return 'Ban';
    case 'to':
      return 'Tổ';
    case 'lop':
      return 'Lớp';
    case 'phong_ban':
      return 'Phòng / Ban';
    case 'command_and_div':
      return 'Quân khu & Sư đoàn';
    case 'school_and_depts':
      return 'Trường QS & Trực thuộc';
    case 'all':
    default:
      return 'Tất cả các cấp đơn vị';
  }
};

// ── Hàm chuẩn hoá chuỗi tìm kiếm không dấu ──
function normalizeSearchText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export const UnitTreeTable: React.FC<UnitTreeTableProps> = ({
  units,
  onAddRoot,
  onAddChild,
  onEdit,
  onDelete,
  onToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<UnitCategory>('all');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  // ── Xây dựng cấu trúc cây đa cấp (Tree Data Structure) & Xử lý Nút Mồ côi ──
  const { rootNodes, orphanCount } = useMemo(() => {
    const map = new Map<string, Unit>();
    const childrenMap = new Map<string, Unit[]>();
    const roots: Unit[] = [];
    const orphans: Unit[] = [];

    // Bước 1: Lập bản đồ tra cứu
    for (const u of units) {
      map.set(u.unit_id, u);
      childrenMap.set(u.unit_id, []);
    }

    // Bước 2: Phân loại gốc, con và nút mồ côi
    for (const u of units) {
      const parentId = u.parent_id ? u.parent_id.trim() : '';
      if (!parentId) {
        roots.push(u);
      } else if (map.has(parentId)) {
        childrenMap.get(parentId)!.push(u);
      } else {
        // Nút mồ côi: có parent_id nhưng parent chưa tồn tại trong danh mục
        orphans.push(u);
      }
    }

    // Thứ tự ưu tiên sắp xếp quân sự:
    // 1. Cấp Quân khu (Quân khu 7)
    // 2. Nhà trường / Viện (Trường Quân sự QK7)
    // 3. Sư đoàn (Sư đoàn 5)
    // 4. Ban Chỉ huy, Trung đoàn
    // 5. Ủy Ban kiểm tra Đảng / Cơ quan Đảng (ở TRÊN Ban Giám hiệu)
    // 6. Ban Giám hiệu (ở DƯỚI Ủy Ban kiểm tra Đảng)
    // 7. Các Phòng chức năng: Phòng Đào tạo -> Phòng Chính trị -> Phòng Hậu cần - Kỹ thuật -> Phòng Tham mưu - Hành chính
    // 8. Các Tiểu đoàn (nằm dưới Phòng Tham mưu - Hành chính)
    // 9. Các Khoa giáo viên (XẾP DƯỚI các Tiểu đoàn)
    // 10. Trung tâm (Trung Tâm GDQP & AN)
    // 11. Lớp đào tạo / Lớp học viên (như Lớp Học viện Chính trị ở DƯỚI các Khoa & DƯỚI Tiểu đoàn 5)
    // 12. Đại đội, Bộ môn, Ban, Tổ
    const getSortWeight = (u: Unit): number => getMilitaryUnitSortWeight(u);

    const sortUnits = (list: Unit[]) => {
      list.sort((a, b) => {
        const wA = getSortWeight(a);
        const wB = getSortWeight(b);
        if (wA !== wB) return wA - wB;
        return a.name.localeCompare(b.name, 'vi');
      });
    };

    sortUnits(roots);
    for (const list of childrenMap.values()) {
      sortUnits(list);
    }
    sortUnits(orphans);

    // Bước 3: Đệ quy chuyển đổi sang UnitTreeNode
    const buildNode = (u: Unit, level: number, isOrphan = false): UnitTreeNode => {
      const rawChildren = childrenMap.get(u.unit_id) || [];
      const childrenNodes = rawChildren.map((child) => buildNode(child, level + 1, false));
      const totalDescendants = childrenNodes.reduce(
        (sum, child) => sum + 1 + child.totalDescendants,
        0
      );

      const parentUnit = u.parent_id ? map.get(u.parent_id) || null : null;

      return {
        unit: u,
        level,
        children: childrenNodes,
        parent: parentUnit,
        isOrphan,
        directChildCount: childrenNodes.length,
        totalDescendants,
        category: getUnitCategory(u),
      };
    };

    // Ghép roots chính thống và các nút mồ côi
    const allRootNodes: UnitTreeNode[] = [
      ...roots.map((r) => buildNode(r, 0, false)),
      ...orphans.map((o) => buildNode(o, 0, true)),
    ];

    return {
      rootNodes: allRootNodes,
      orphanCount: orphans.length,
    };
  }, [units]);

  // ── Tính toán các key mở mặc định gọn gàng (chỉ mở cấp Quân khu level 0 và Nhà trường / Sư đoàn level 1) ──
  const getDefaultExpandedKeys = (nodes: UnitTreeNode[]): Set<string> => {
    const keys = new Set<string>();
    const collect = (list: UnitTreeNode[]) => {
      for (const node of list) {
        if (node.level <= 1 && node.children.length > 0) {
          keys.add(node.unit.unit_id);
          collect(node.children);
        }
      }
    };
    collect(nodes);
    return keys;
  };

  // ── Mở mặc định gọn gàng ban đầu: Chỉ mở đến cấp Nhà trường / Sư đoàn, các phòng ban/tiểu đoàn thu gọn ──
  useEffect(() => {
    setExpandedKeys(getDefaultExpandedKeys(rootNodes));
  }, [rootNodes]);

  // ── Tính toán Mini Stat Pills ──
  const stats = useMemo(() => {
    let trungUong = 0;
    let quanKhu = 0;
    let suDoan = 0;
    let schoolAndDepts = 0;

    for (const u of units) {
      const cat = getUnitCategory(u);
      if (cat === 'trung_uong') trungUong++;
      else if (cat === 'quan_khu') quanKhu++;
      else if (cat === 'su_doan') suDoan++;

      if (
        cat === 'nha_truong' ||
        cat === 'trung_tam' ||
        cat === 'phong' ||
        cat === 'ban' ||
        cat === 'co_quan' ||
        cat === 'khoa' ||
        cat === 'bo_mon' ||
        cat === 'to' ||
        cat === 'lop' ||
        cat === 'phong_ban' ||
        u.parent_id === 'TQS' ||
        u.parent_id === 'TQS-QK7'
      ) {
        schoolAndDepts++;
      }
    }

    return {
      total: units.length,
      trungUong,
      quanKhu,
      suDoan,
      schoolAndDepts,
      orphan: orphanCount,
    };
  }, [units, orphanCount]);

  // ── Xử lý Tìm kiếm Thông Minh & Tự động Mở Rộng Cha - Con khi Tìm kiếm hoặc Lọc ──
  const normalizedQuery = useMemo(() => normalizeSearchText(searchQuery), [searchQuery]);

  // ── Kiểm tra hiển thị node theo Tìm kiếm & Bộ lọc ──
  const isNodeMatching = (node: UnitTreeNode): boolean => {
    if (selectedCategory !== 'all') {
      if (selectedCategory === 'school_and_depts') {
        const isSchoolOrDept =
          node.category === 'nha_truong' ||
          node.category === 'trung_tam' ||
          node.category === 'phong' ||
          node.category === 'ban' ||
          node.category === 'co_quan' ||
          node.category === 'khoa' ||
          node.category === 'bo_mon' ||
          node.category === 'to' ||
          node.category === 'lop' ||
          node.category === 'phong_ban' ||
          node.unit.unit_id === 'TQS' ||
          node.unit.unit_id === 'TQS-QK7' ||
          node.unit.parent_id === 'TQS' ||
          node.unit.parent_id === 'TQS-QK7' ||
          node.parent?.unit_id === 'TQS' ||
          node.parent?.unit_id === 'TQS-QK7';
        if (!isSchoolOrDept) return false;
      } else {
        if (node.category !== selectedCategory) return false;
      }
    }
    if (normalizedQuery) {
      const id = normalizeSearchText(node.unit.unit_id);
      const name = normalizeSearchText(node.unit.name);
      return id.includes(normalizedQuery) || name.includes(normalizedQuery);
    }
    return true;
  };

  const hasMatchingDescendant = (node: UnitTreeNode): boolean => {
    if (isNodeMatching(node)) return true;
    return node.children.some((child) => hasMatchingDescendant(child));
  };

  useEffect(() => {
    if (!normalizedQuery && selectedCategory === 'all') return;

    const matchedAncestorKeys = new Set<string>();

    const traverse = (node: UnitTreeNode, ancestorPath: string[]): boolean => {
      const isSelfMatch = isNodeMatching(node);
      let isChildMatch = false;

      const currentPath = [...ancestorPath, node.unit.unit_id];

      for (const child of node.children) {
        const childMatched = traverse(child, currentPath);
        if (childMatched) isChildMatch = true;
      }

      if (isSelfMatch || isChildMatch) {
        for (const parentId of ancestorPath) {
          matchedAncestorKeys.add(parentId);
        }
        if (node.children.length > 0) {
          matchedAncestorKeys.add(node.unit.unit_id);
        }
        return true;
      }

      return false;
    };

    for (const root of rootNodes) {
      traverse(root, []);
    }

    if (matchedAncestorKeys.size > 0) {
      setExpandedKeys((prev) => {
        const next = new Set(prev);
        matchedAncestorKeys.forEach((key) => next.add(key));
        return next;
      });
    }
  }, [normalizedQuery, selectedCategory, rootNodes]);

  // ── Thao tác Đóng / Mở cây ──
  const toggleExpand = (unitId: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(unitId)) {
        next.delete(unitId);
      } else {
        next.add(unitId);
      }
      return next;
    });
  };

  const handleExpandAll = () => {
    const allWithChildren = new Set<string>();
    const collectAll = (nodes: UnitTreeNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          allWithChildren.add(n.unit.unit_id);
          collectAll(n.children);
        }
      }
    };
    collectAll(rootNodes);
    setExpandedKeys(allWithChildren);
  };

  const handleCollapseAll = () => {
    setExpandedKeys((prev) => {
      const defaultKeys = getDefaultExpandedKeys(rootNodes);
      let hasDeepKeys = false;
      for (const k of prev) {
        if (!defaultKeys.has(k)) {
          hasDeepKeys = true;
          break;
        }
      }
      if (hasDeepKeys) {
        return defaultKeys;
      }
      const rootOnly = new Set<string>();
      for (const r of rootNodes) {
        if (r.children.length > 0) rootOnly.add(r.unit.unit_id);
      }
      if (prev.size > rootOnly.size) {
        return rootOnly;
      }
      return new Set();
    });
  };

  // ── Làm phẳng cây thành danh sách hàng hiển thị (Flatten for Table) ──
  interface FlatRow {
    node: UnitTreeNode;
    isExpanded: boolean;
    hasChildren: boolean;
    isLastChild: boolean;
    ancestorHasNextSibling: boolean[];
    isSelfMatched: boolean;
  }

  const flatRows = useMemo(() => {
    const rows: FlatRow[] = [];

    const flatten = (
      nodes: UnitTreeNode[],
      ancestorHasNext: boolean[] = []
    ) => {
      const visibleNodes = nodes.filter((n) => {
        if (!normalizedQuery && selectedCategory === 'all') return true;
        return hasMatchingDescendant(n);
      });

      visibleNodes.forEach((node, index) => {
        const isLastChild = index === visibleNodes.length - 1;
        const hasChildren = node.children.length > 0;
        const isExpanded = expandedKeys.has(node.unit.unit_id);
        const isSelfMatched =
          Boolean(normalizedQuery || selectedCategory !== 'all') && isNodeMatching(node);

        rows.push({
          node,
          isExpanded,
          hasChildren,
          isLastChild,
          ancestorHasNextSibling: ancestorHasNext,
          isSelfMatched,
        });

        if (hasChildren && isExpanded) {
          flatten(node.children, [...ancestorHasNext, !isLastChild]);
        }
      });
    };

    flatten(rootNodes, []);
    return rows;
  }, [rootNodes, expandedKeys, normalizedQuery, selectedCategory]);

  // ── Highlight chữ khi tìm kiếm ──
  const renderHighlightedText = (text: string, isCode = false) => {
    if (!normalizedQuery) return text;

    const normText = normalizeSearchText(text);
    const matchIndex = normText.indexOf(normalizedQuery);
    if (matchIndex === -1) return text;

    const before = text.slice(0, matchIndex);
    const matched = text.slice(matchIndex, matchIndex + normalizedQuery.length);
    const after = text.slice(matchIndex + normalizedQuery.length);

    return (
      <>
        {before}
        <mark
          className={`rounded px-1 py-0.5 font-bold ${
            isCode
              ? 'bg-amber-300/80 text-amber-950 dark:bg-amber-400/40 dark:text-amber-200'
              : 'bg-emerald-200 text-emerald-900 dark:bg-emerald-600/40 dark:text-emerald-100'
          }`}
        >
          {matched}
        </mark>
        {after}
      </>
    );
  };

  // ── Xử lý Xóa an toàn (Safe Delete UX) ──
  const handleSafeDelete = (node: UnitTreeNode) => {
    if (node.directChildCount > 0) {
      if (onToast) {
        onToast(
          `Không thể xóa đơn vị "${node.unit.name}" vì đang có ${node.directChildCount} đơn vị cấp dưới trực thuộc. Vui lòng chuyển hoặc xóa các đơn vị con trước!`,
          'error'
        );
      } else {
        alert(
          `Không thể xóa đơn vị "${node.unit.name}" đang có cấp dưới trực thuộc. Vui lòng xóa hoặc chuyển các đơn vị con trước!`
        );
      }
      return;
    }
    onDelete(node.unit);
  };

  return (
    <div className="space-y-4">
      {/* ── 1. HEADER CHÍNH ── */}
      <div data-tour="adm-unit-head" className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-900/40 dark:border-emerald-500/30 dark:text-emerald-300 flex items-center justify-center shadow-xs">
              <Building className="w-5 h-5" />
            </div>
            <span>Danh Mục Đơn Vị Quân Khu</span>
            <span className="text-xs px-3 py-1 rounded-full font-mono font-bold bg-emerald-500/10 text-emerald-800 border border-emerald-600/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30">
              {units.length} đơn vị
            </span>
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Cấu trúc cây phân cấp chỉ huy, phòng ban cơ quan và các đơn vị tác chiến trực thuộc Quân khu 7
          </p>
        </div>

        <button
          onClick={onAddRoot}
          className="px-3.5 py-2 bg-gradient-to-r from-[#14532d] via-[#166534] to-[#15803d] hover:from-[#166534] hover:to-[#15803d] text-white font-semibold rounded-lg text-xs flex items-center gap-1.5 shadow-md shadow-emerald-950/20 hover:shadow-xs transition-all cursor-pointer shrink-0 border border-amber-500/25 active:scale-95"
          title="Tạo mới đơn vị cấp cao hoặc đơn vị độc lập"
        >
          <Plus className="w-3.5 h-3.5" /> Thêm đơn vị mới
        </button>
      </div>

      {/* ── 2. DẢI THẺ THỐNG KÊ THU GỌN (MINI STAT PILLS) — TỐI ƯU CẢ LIGHT & DARK MODE ── */}
      <div data-tour="adm-unit-pills" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* Pill 1: Tổng số */}
        <div
          onClick={() => setSelectedCategory('all')}
          className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-center justify-between ${
            selectedCategory === 'all'
              ? 'bg-emerald-100/90 border-emerald-400 text-emerald-950 dark:bg-emerald-950/50 dark:border-emerald-500/50 dark:text-white shadow-xs'
              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-900/80 dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Toàn hệ thống</p>
              <p className="text-xl font-bold text-slate-900 dark:text-white leading-tight">
                {stats.total} <span className="text-xs font-normal text-slate-500">đơn vị</span>
              </p>
            </div>
          </div>
          {selectedCategory === 'all' && (
            <div className="w-2.5 h-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400 animate-pulse" />
          )}
        </div>

        {/* Pill 2: Cấp Trung ương / Bộ */}
        <div
          onClick={() =>
            setSelectedCategory((prev) => (prev === 'trung_uong' ? 'all' : 'trung_uong'))
          }
          className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-center justify-between ${
            selectedCategory === 'trung_uong'
              ? 'bg-rose-100/90 border-rose-400 text-rose-950 dark:bg-rose-950/50 dark:border-rose-500/50 dark:text-rose-300 shadow-xs'
              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-900/80 dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:border-rose-500/30 dark:text-rose-300 flex items-center justify-center shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Cấp Trung ương / Bộ</p>
              <p className="text-xl font-bold text-rose-700 dark:text-rose-400 leading-tight">
                {stats.trungUong}{' '}
                <span className="text-xs font-normal text-slate-500">cơ quan</span>
              </p>
            </div>
          </div>
          {selectedCategory === 'trung_uong' && (
            <div className="w-2.5 h-2.5 rounded-full bg-rose-600 dark:bg-rose-400" />
          )}
        </div>

        {/* Pill 3: Cấp Quân khu */}
        <div
          onClick={() =>
            setSelectedCategory((prev) => (prev === 'quan_khu' ? 'all' : 'quan_khu'))
          }
          className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-center justify-between ${
            selectedCategory === 'quan_khu'
              ? 'bg-amber-100/90 border-amber-400 text-amber-950 dark:bg-amber-950/50 dark:border-amber-500/50 dark:text-amber-300 shadow-xs'
              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-900/80 dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Cấp Quân khu</p>
              <p className="text-xl font-bold text-amber-700 dark:text-amber-400 leading-tight">
                {stats.quanKhu}{' '}
                <span className="text-xs font-normal text-slate-500">đầu mối</span>
              </p>
            </div>
          </div>
          {selectedCategory === 'quan_khu' && (
            <div className="w-2.5 h-2.5 rounded-full bg-amber-600 dark:bg-amber-400" />
          )}
        </div>

        {/* Pill 4: Trường Quân sự & Trực thuộc */}
        <div
          onClick={() =>
            setSelectedCategory((prev) => (prev === 'school_and_depts' ? 'all' : 'school_and_depts'))
          }
          className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex items-center justify-between ${
            selectedCategory === 'school_and_depts' || selectedCategory === 'nha_truong'
              ? 'bg-sky-100/90 border-sky-400 text-sky-950 dark:bg-sky-950/50 dark:border-sky-500/50 dark:text-sky-300 shadow-xs'
              : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-900/80 dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 border border-sky-200 dark:bg-sky-500/15 dark:border-sky-500/30 dark:text-sky-300 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">Trường QS & Trực thuộc</p>
              <p className="text-xl font-bold text-sky-700 dark:text-sky-400 leading-tight">
                {stats.schoolAndDepts}{' '}
                <span className="text-xs font-normal text-slate-500">đơn vị</span>
              </p>
            </div>
          </div>
          {(selectedCategory === 'school_and_depts' || selectedCategory === 'nha_truong') && (
            <div className="w-2.5 h-2.5 rounded-full bg-sky-600 dark:bg-sky-400" />
          )}
        </div>
      </div>

      {/* Cảnh báo nếu có nút mồ côi */}
      {orphanCount > 0 && (
        <div className="p-3.5 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/25 rounded-xl flex items-center gap-3 text-sm text-amber-900 dark:text-amber-300">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <span className="font-bold">Phát hiện {orphanCount} đơn vị có cấp trên chưa đăng ký:</span>{' '}
            Hệ thống đã tự động đưa các đơn vị này ra danh sách gốc kèm nhãn cảnh báo để tránh thất thoát dữ liệu.
          </div>
        </div>
      )}

      {/* ── 3. THANH TÌM KIẾM, BỘ LỌC VÀ NÚT MỞ RỘNG/THU GỌN ── */}
      <div data-tour="adm-unit-tools" className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white dark:bg-slate-900/80 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-3">
          {/* Ô tìm kiếm */}
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4.5 h-4.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo mã (QK7, TD4...) hoặc tên đơn vị..."
              className="w-full pl-10 pr-9 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 dark:focus:border-emerald-500 dark:focus:ring-emerald-500/20 transition-all font-medium"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-full transition"
                title="Xóa tìm kiếm"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Bộ lọc phân loại đơn vị */}
          <div className="flex items-center gap-2 shrink-0">
            <Filter className="w-4 h-4 text-slate-400 ml-1 hidden sm:block" />
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as UnitCategory)}
              className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 dark:focus:border-emerald-500 dark:focus:ring-emerald-500/20 transition-all font-semibold cursor-pointer"
            >
              <option value="all">Tất cả các cấp đơn vị</option>
              <option value="trung_uong">Cấp Trung ương / Bộ</option>
              <option value="quan_khu">Cấp Quân khu</option>
              <option value="school_and_depts">Trường QS & Trực thuộc</option>
              <option value="su_doan">Sư đoàn</option>
              <option value="trung_doan">Trung đoàn / Lữ đoàn</option>
              <option value="tieu_doan">Tiểu đoàn</option>
              <option value="dai_doi">Đại đội</option>
              <option value="ban_chi_huy">Ban Chỉ huy</option>
              <option value="nha_truong">Nhà trường / Viện</option>
              <option value="trung_tam">Trung tâm</option>
              <option value="co_quan">Cơ quan</option>
              <option value="khoa">Khoa</option>
              <option value="bo_mon">Bộ môn</option>
              <option value="phong">Phòng</option>
              <option value="ban">Ban</option>
              <option value="to">Tổ</option>
              <option value="lop">Lớp</option>
            </select>
          </div>
        </div>

        {/* Nút Mở rộng tất cả / Thu gọn tất cả */}
        <div className="flex items-center gap-2 shrink-0 self-end md:self-auto">
          <button
            onClick={handleExpandAll}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold rounded-xl text-sm flex items-center gap-2 transition-all cursor-pointer border border-slate-300 dark:border-slate-700"
            title="Mở rộng tất cả các nhánh cấp dưới"
          >
            <FolderOpen className="w-4 h-4 text-emerald-700 dark:text-emerald-400" /> Mở rộng
          </button>
          <button
            onClick={handleCollapseAll}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold rounded-xl text-sm flex items-center gap-2 transition-all cursor-pointer border border-slate-300 dark:border-slate-700"
            title="Thu gọn cây về cấp cao nhất"
          >
            <FolderClosed className="w-4 h-4 text-slate-500 dark:text-slate-400" /> Thu gọn
          </button>
        </div>
      </div>

      {/* ── 4. BẢNG PHÂN CẤP CÂY (TREE TABLE UI) ── */}
      <div data-tour="adm-unit-table" className="bg-white dark:bg-[#111827] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm transition-colors duration-200">
        <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
          <table className="w-full text-left text-sm text-slate-800 dark:text-slate-200 min-w-[820px]">
            <thead className="bg-slate-100/90 dark:bg-slate-900/95 text-slate-700 dark:text-slate-300 uppercase text-xs border-b border-slate-200 dark:border-slate-800 font-bold tracking-wider">
              <tr>
                <th className="py-3.5 px-3 w-[43%] min-w-[260px]">Cấu Trúc Phân Cấp & Tên Đơn Vị</th>
                <th className="py-3.5 px-3 w-[13%] whitespace-nowrap">Mã Định Danh</th>
                <th className="py-3.5 px-3 w-[21%] whitespace-nowrap">Đơn Vị Cấp Trên</th>
                <th className="py-3.5 px-3 w-[11%] text-center whitespace-nowrap">Quy Mô</th>
                <th className="py-3.5 px-3 w-[12%] text-right pr-4 whitespace-nowrap qk7-sticky-action-th">Thao Tác</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
              {flatRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-14 text-center text-slate-400 dark:text-slate-500">
                    <div className="max-w-xs mx-auto space-y-2">
                      <HelpCircle className="w-9 h-9 mx-auto text-slate-400" />
                      <p className="font-semibold text-slate-700 dark:text-slate-300 text-base">Không tìm thấy đơn vị nào</p>
                      <p className="text-xs text-slate-500">
                        {searchQuery || selectedCategory !== 'all'
                          ? 'Thử thay đổi từ khóa tìm kiếm hoặc đặt lại bộ lọc'
                          : 'Chưa có dữ liệu đơn vị trong hệ thống'}
                      </p>
                      {(searchQuery || selectedCategory !== 'all') && (
                        <button
                          onClick={() => {
                            setSearchQuery('');
                            setSelectedCategory('all');
                          }}
                          className="mt-2 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 border border-emerald-300 dark:border-emerald-500/30 rounded-lg transition"
                        >
                          Xóa bộ lọc tìm kiếm
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                flatRows.map(
                  ({
                    node,
                    isExpanded,
                    hasChildren,
                    isLastChild,
                    ancestorHasNextSibling,
                    isSelfMatched,
                  }) => {
                    const { unit, level, category, isOrphan, directChildCount } = node;
                    const catCfg = CATEGORY_CONFIG[category];
                    const IconComp = catCfg.icon;

                    return (
                      <tr
                        key={unit.unit_id}
                        className={`group transition-all duration-200 ${
                          isSelfMatched
                            ? 'bg-emerald-100/60 dark:bg-emerald-950/30 border-l-4 border-l-emerald-600'
                            : 'hover:bg-emerald-50/40 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        {/* ── CỘT 1: CẤU TRÚC PHÂN CẤP & TÊN ĐƠN VỊ ── */}
                        <td className="py-3 px-3">
                          <div className="flex items-center min-w-0">
                            {/* Dãy đường kẻ dẫn hướng thụt lề (Tree Guide Lines) */}
                            {level > 0 && (
                              <div
                                className="flex items-center shrink-0 self-stretch"
                                style={{ width: `${level * 28}px` }}
                              >
                                {Array.from({ length: level }).map((_, idx) => {
                                  const isLastLevel = idx === level - 1;
                                  return (
                                    <div
                                      key={idx}
                                      className="w-7 h-full min-h-[38px] relative flex items-center justify-center shrink-0"
                                    >
                                      {/* Đường kẻ dọc nếu nhánh trước đó còn node anh em */}
                                      {!isLastLevel && ancestorHasNextSibling[idx] && (
                                        <div className="absolute -top-3.5 -bottom-3.5 left-3 w-px bg-slate-300 dark:bg-slate-700/60" />
                                      )}
                                      {/* Đầu nối nhánh L cho cấp hiện tại */}
                                      {isLastLevel && (
                                        <>
                                          <div className="absolute -top-3.5 h-[calc(50%+14px)] left-3 w-px bg-slate-300 dark:bg-slate-700/70" />
                                          <div className="absolute top-1/2 left-3 w-3.5 border-b border-slate-300 dark:border-slate-700/70" />
                                          {!isLastChild && (
                                            <div className="absolute top-1/2 h-[calc(50%+14px)] left-3 w-px bg-slate-300 dark:bg-slate-700/70" />
                                          )}
                                        </>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Nút Toggle Mở/Đóng hoặc Dấu chấm căn dòng */}
                            <div className="min-w-[24px] flex items-center justify-center shrink-0 mr-2">
                              {hasChildren ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleExpand(unit.unit_id);
                                  }}
                                  className="w-6 h-6 qk7-ipad-touch-btn flex items-center justify-center rounded-md bg-white hover:bg-emerald-50 border border-slate-300 text-slate-700 hover:text-emerald-700 dark:bg-slate-800 dark:hover:bg-emerald-900/60 dark:border-slate-700 dark:text-slate-300 dark:hover:text-white transition-all cursor-pointer shadow-2xs"
                                  title={isExpanded ? 'Thu gọn cấp con' : 'Mở rộng cấp con'}
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </button>
                              ) : (
                                <div className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-600" />
                              )}
                            </div>

                            {/* Icon đại diện theo Loại đơn vị */}
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mr-3 shadow-2xs ${catCfg.iconBgClass}`}
                              title={catCfg.label}
                            >
                              <IconComp className="w-4 h-4" />
                            </div>

                            {/* Tên đơn vị & Badge chống bung dòng */}
                            <div className="flex items-center min-w-0 pr-2 gap-2 flex-nowrap">
                              <span
                                className={`truncate ${
                                  level === 0
                                    ? 'text-base font-bold text-slate-900 dark:text-white tracking-wide'
                                    : level === 1
                                    ? 'text-sm font-semibold text-slate-900 dark:text-slate-100'
                                    : 'text-sm font-medium text-slate-800 dark:text-slate-200'
                                }`}
                                title={unit.name}
                              >
                                {renderHighlightedText(unit.name)}
                              </span>

                              {/* Nhãn loại đơn vị thu gọn (không wrap) */}
                              <span
                                className={`text-xs px-2 py-0.5 rounded font-medium border shrink-0 whitespace-nowrap ${catCfg.badgeClass}`}
                              >
                                {catCfg.label}
                              </span>

                              {/* Nhãn cảnh báo nút mồ côi */}
                              {isOrphan && (
                                <span className="text-xs px-2 py-0.5 rounded font-semibold bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 shrink-0 whitespace-nowrap">
                                  ⚠️ Chưa khớp cấp trên
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* ── CỘT 2: MÃ ĐỊNH DANH (BADGE MONOSPACE AMBER) ── */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className="bg-amber-100/90 text-amber-900 border border-amber-300 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25 font-mono tabular-nums text-xs px-2.5 py-1 rounded-lg font-bold tracking-wider inline-flex items-center shadow-2xs"
                            title={`Mã định danh đơn vị: ${unit.unit_id}`}
                          >
                            {renderHighlightedText(unit.unit_id, true)}
                          </span>
                        </td>

                        {/* ── CỘT 3: ĐƠN VỊ CẤP TRÊN (KHÔNG HIỂN THỊ MÃ ĐƠN VỊ, NẾU RỖNG THÌ ĐỂ TRỐNG —) ── */}
                        <td className="py-3 px-3">
                          {node.parent ? (
                            <span
                              className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate inline-block max-w-[180px]"
                              title={`Trực thuộc: ${node.parent.name}`}
                            >
                              {node.parent.name}
                            </span>
                          ) : unit.parent_id && isOrphan ? (
                            <span
                              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-0.5 rounded-lg bg-rose-100 border border-rose-300 text-rose-800 dark:bg-rose-500/10 dark:border-rose-500/25 dark:text-rose-400 font-medium"
                              title={`Cấp trên "${unit.parent_id}" chưa có bản ghi`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                              Chưa có hồ sơ
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500 dark:text-slate-400 italic px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 whitespace-nowrap">
                              Cấp cao nhất
                            </span>
                          )}
                        </td>

                        {/* ── CỘT 4: QUY MÔ TRỰC THUỘC ── */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {directChildCount > 0 ? (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-800 border border-emerald-600/25 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25 shadow-2xs"
                              title={`${directChildCount} đơn vị cấp dưới trực tiếp (${node.totalDescendants} đơn vị tất cả các cấp con)`}
                            >
                              <Users className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                              {directChildCount} đơn vị
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-600 font-mono">—</span>
                          )}
                        </td>

                        {/* ── CỘT 5: THAO TÁC (CONTEXTUAL ACTIONS) ── */}
                        <td className="py-3 px-3 text-right whitespace-nowrap pr-4 qk7-sticky-action-td">
                          <div data-tour="adm-unit-actions" className="inline-flex items-center gap-1.5">
                            {/* Nút +: Thêm đơn vị con trực thuộc */}
                            <button
                              type="button"
                              onClick={() => onAddChild(unit)}
                              className="p-2 qk7-ipad-action-icon bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 text-emerald-800 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:text-emerald-300 dark:border-emerald-500/30 rounded-lg transition-all cursor-pointer shadow-2xs active:scale-95"
                              title={`Thêm đơn vị con trực thuộc "${unit.name}"`}
                            >
                              <Plus className="w-4 h-4" />
                            </button>

                            {/* Nút Sửa: Mở Modal chỉnh sửa */}
                            <button
                              type="button"
                              onClick={() => onEdit(unit)}
                              className="p-2 qk7-ipad-action-icon bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700 rounded-lg transition-all cursor-pointer shadow-2xs active:scale-95"
                              title={`Sửa thông tin đơn vị "${unit.name}"`}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>

                            {/* Nút Xóa: Safe Delete UX có cảnh báo nếu có con */}
                            <button
                              type="button"
                              onClick={() => handleSafeDelete(node)}
                              className={`p-2 qk7-ipad-action-icon rounded-lg transition-all shadow-2xs ${
                                directChildCount > 0
                                  ? 'bg-slate-100 border border-slate-200 text-slate-400 dark:bg-slate-800/40 dark:border-slate-800 dark:text-slate-600 cursor-not-allowed opacity-50'
                                  : 'bg-rose-100 hover:bg-rose-200 border border-rose-300 text-rose-800 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-400 dark:border-rose-900/40 cursor-pointer active:scale-95'
                              }`}
                              title={
                                directChildCount > 0
                                  ? `Không thể xóa: Có ${directChildCount} đơn vị cấp dưới trực thuộc`
                                  : `Xóa đơn vị "${unit.name}"`
                              }
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                )
              )}
            </tbody>
          </table>
        </div>

        {/* Chân bảng thông tin số liệu */}
        <div className="py-3 px-4 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-600 dark:text-slate-400 gap-2 font-medium">
          <div className="flex items-center gap-3">
            <span>
              Đang hiển thị <strong className="text-slate-900 dark:text-slate-100 font-bold">{flatRows.length}</strong> / {units.length} đơn vị
            </span>
            {selectedCategory !== 'all' && (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                (Đang lọc theo: {getCategoryFilterLabel(selectedCategory)})
              </span>
            )}
            {searchQuery && (
              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                (Từ khóa: &quot;{searchQuery}&quot;)
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
            <span>Nhấp vào nút <strong className="text-emerald-700 dark:text-emerald-400 font-bold">+</strong> ở từng dòng để thêm cấp con</span>
          </div>
        </div>
      </div>
    </div>
  );
};
