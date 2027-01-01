// usertable.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { Tooltip } from 'antd';
import { User } from '../../types/user';
import { useAuth } from '../../hooks/useAuth';
import { isProtectedUser } from '../../constants/protectedAccounts';
import { Pencil, KeyRound, Trash2, Fingerprint, Shield, KeySquare } from 'lucide-react';
import { PaginationBar } from '../common/PaginationBar';
import { usePageTransition } from '../common/PageTransitionStage';

export interface UserTableProps {
  users: User[];
  onEdit: (user: User) => void;
  onUpdateCredentials: (user: User) => void;
  onDelete: (user: User) => void;
  onEnrollFingerprint?: (user: User) => void;
  onGrantPermission?: (user: User) => void;
  onViewPermissions?: (user: User) => void;
  onUnlock?: (user: User) => void;
  loading?: boolean;
  pageSize?: number;
  // ✅ Đã thêm prop quản lý PIN
  onManagePin?: (user: User) => void; 
}

export const UserTable: React.FC<UserTableProps> = ({
  users,
  onEdit,
  onUpdateCredentials,
  onDelete,
  onEnrollFingerprint,
  onGrantPermission,
  onViewPermissions,
  onUnlock,
  loading = false,
  pageSize = 10,
  onManagePin,
}) => {
  // Lấy trạng thái quyền của user đang đăng nhập
  const { user, hasPermission } = useAuth();
  const isAdminUser = (user?.roles || []).includes('ROL-01');
  const canDeleteUser = hasPermission('USER_DELETE');
  const canIssuePin = hasPermission('USER_PIN_GENERATE'); // Admin luôn có

  const [currentPage, setCurrentPage] = useState<number>(1);

  // Tự động reset trang về 1 khi số lượng users thay đổi (do search/filter)
  useEffect(() => {
    setCurrentPage(1);
  }, [users.length]);

  const totalPages = Math.ceil(users.length / pageSize) || 1;
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const tbodyRef = usePageTransition<HTMLTableSectionElement>(safeCurrentPage, { mode: 'row' });

  const pagedUsers = useMemo(() => {
    const start = (safeCurrentPage - 1) * pageSize;
    return users.slice(start, start + pageSize);
  }, [users, safeCurrentPage, pageSize]);

  return (
    <div data-tour="adm-users-table" className="bg-white dark:bg-slate-900/80 backdrop-blur-md rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm transition-colors duration-200">
      <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
        <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300 min-w-[960px]">
          <thead className="bg-slate-50 dark:bg-slate-900/90 text-slate-500 dark:text-slate-400 text-[11px] uppercase border-b border-slate-200 dark:border-slate-800 tracking-wider">
            <tr>
              <th className="py-3 px-2.5 whitespace-nowrap">Mã</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Họ và tên</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Cấp bậc / Chức vụ</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Vai trò</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Đơn vị</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Bảo mật</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Quyền</th>
              <th className="py-3 px-2.5 whitespace-nowrap">Trạng thái</th>
              <th className="py-3 px-2.5 text-right whitespace-nowrap qk7-sticky-action-th">Thao tác</th>
            </tr>
          </thead>
          <tbody ref={tbodyRef} className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
            {loading ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-slate-500 dark:text-slate-400">
                  Đang tải danh sách người dùng...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-slate-400 dark:text-slate-500">
                  Không tìm thấy người dùng nào phù hợp
                </td>
              </tr>
            ) : (
              pagedUsers.map((u) => (
                <tr
                  key={u.user_id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-2.5 px-2.5 font-mono tabular-nums font-semibold whitespace-nowrap">
                    <span className="font-mono tabular-nums text-[11px] px-2 py-0.5 rounded-md text-amber-800 bg-amber-500/10 border border-amber-600/25 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/25 font-bold tracking-wider inline-block">
                      {u.user_id}
                    </span>
                  </td>
                  <td className="py-2.5 px-2.5 font-semibold text-slate-900 dark:text-white">
                    <div className="flex flex-col gap-0.5 max-w-[145px]">
                      <span className="truncate" title={u.full_name}>{u.full_name}</span>

                      {/* ✅ BADGE CẢNH BÁO USER ĐANG XIN CẤP PIN */}
                      {u.pin_requested && (
                        <span className="inline-flex items-center gap-1 self-start bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.25 rounded-full animate-pulse shadow-sm whitespace-nowrap">
                          <span className="w-1.5 h-1.5 rounded-full bg-white"></span>
                          {u.has_pin ? 'Xin PIN mới' : 'Chờ cấp PIN'}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5">
                    <div className="max-w-[155px] leading-snug">
                      <div className="text-slate-800 dark:text-slate-200 font-semibold truncate" title={u.rank_name || undefined}>
                        {u.rank_name || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate" title={u.position || undefined}>
                        {u.position || '—'}
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5">
                    {(() => {
                      const roles = (u.role_names && u.role_names.length > 0)
                        ? u.role_names
                        : (u.roles && u.roles.length > 0)
                        ? u.roles
                        : [];
                      if (roles.length === 0) {
                        return <span className="text-slate-400 dark:text-slate-600">—</span>;
                      }
                      const visibleRoles = roles.slice(0, 2);
                      const extraRoles = roles.slice(2);
                      return (
                        <div className="flex flex-wrap items-center gap-1 max-w-[165px]">
                          {visibleRoles.map((rn, idx) => {
                            const isAdmin = rn.toLowerCase().includes('admin');
                            return (
                              <span
                                key={idx}
                                className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded truncate max-w-[140px] border ${
                                  isAdmin
                                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
                                    : 'bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-500/25'
                                }`}
                                title={rn}
                              >
                                {rn}
                              </span>
                            );
                          })}
                          {extraRoles.length > 0 && (
                            <Tooltip
                              title={
                                <div className="space-y-0.5 text-xs">
                                  <div className="font-bold text-amber-300 mb-1">Toàn bộ {roles.length} vai trò:</div>
                                  {roles.map((r, i) => (
                                    <div key={i}>• {r}</div>
                                  ))}
                                </div>
                              }
                              placement="top"
                            >
                              <span className="inline-block text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 cursor-help whitespace-nowrap">
                                +{extraRoles.length}
                              </span>
                            </Tooltip>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="py-2.5 px-2.5 text-slate-600 dark:text-slate-300">
                    <span className="block truncate max-w-[145px]" title={u.unit_name || undefined}>
                      {u.unit_name || '—'}
                    </span>
                  </td>
                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                    <span
                      className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap border ${
                        (u.clearance_level_id || 1) >= 5
                          ? 'bg-red-500/15 text-[#b91c1c] dark:text-rose-300 border-red-500/35'
                          : (u.clearance_level_id || 1) === 4
                          ? 'bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-500/35'
                          : (u.clearance_level_id || 1) === 3
                          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
                          : (u.clearance_level_id || 1) === 2
                          ? 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 border-sky-300 dark:border-sky-500/35'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {u.clearance_name || `Mức ${u.clearance_level_id}`}
                    </span>
                  </td>
                  {/* Cột Quyền — click để xem chi tiết (nếu có onViewPermissions) */}
                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                    <div
                      className={`flex items-center gap-1 ${
                        onViewPermissions
                          ? 'cursor-pointer hover:opacity-80 transition'
                          : ''
                      }`}
                      onClick={onViewPermissions ? () => onViewPermissions(u) : undefined}
                      title={onViewPermissions ? 'Xem chi tiết quyền' : undefined}
                      role={onViewPermissions ? 'button' : undefined}
                    >
                      <span className="text-[11px] font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {(u.permissions || []).length}
                      </span>
                      {(u.roles || []).length > 0 && (
                        <span className="text-[10px] text-slate-400">
                          +{(u.roles || []).length}r
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      <span
                        className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap border ${
                          u.status === 'active' || !u.status
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30'
                        }`}
                      >
                        {u.status === 'active' || !u.status ? 'Hoạt động' : 'Khóa'}
                      </span>
                      {u.status === 'locked' && onUnlock && (
                        <button
                          onClick={() => onUnlock(u)}
                          className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 dark:text-emerald-300 border border-emerald-300/60 transition cursor-pointer text-[10px] font-bold flex items-center gap-1 shadow-2xs"
                          title="Mở khóa tài khoản ngay"
                        >
                          <KeyRound className="w-2.5 h-2.5" />
                          <span>Mở</span>
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap qk7-sticky-action-td">
                    <div data-tour="adm-user-actions" className="inline-flex items-center justify-end gap-1">
                      {/* 1. Nút Đăng ký / Cập nhật Vân tay */}
                      {onEnrollFingerprint && (
                        <button
                          onClick={() => onEnrollFingerprint(u)}
                          className={`p-1.5 qk7-ipad-action-icon rounded-lg transition-all cursor-pointer btn-tactile active:scale-95 ${
                            u.has_fingerprint
                              ? 'bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-700 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-800/50'
                              : 'bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:hover:bg-amber-900/70 dark:text-amber-300 dark:border-amber-800/50'
                          }`}
                          title={
                            u.has_fingerprint
                              ? 'Đã có vân tay (Nhấn để thay thế / dán đè)'
                              : 'Chưa có vân tay (Nhấn để thêm vân tay)'
                          }
                        >
                          <Fingerprint className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* 2. Nút Quản lý PIN — chỉ hiện cho quân nhân Cấp ≥ 4 */}
                      {onManagePin && canIssuePin && (u.clearance_level_id || 1) >= 4 && (
                        <Tooltip
                          title={
                            u.has_pin
                              ? '🔑 Quản lý PIN (đã cấp) — cho xem lại hoặc đổi mã'
                              : '🔑 Quản lý PIN (chưa cấp) — cấp mã PIN'
                          }
                          placement="top"
                        >
                          <button
                            type="button"
                            onClick={() => onManagePin(u)}
                            className={`p-1.5 qk7-ipad-action-icon rounded-lg transition-all cursor-pointer btn-tactile active:scale-95 ${
                              u.has_pin
                                ? 'bg-cyan-50 hover:bg-cyan-100 border border-cyan-300 text-cyan-700 dark:bg-cyan-950/40 dark:hover:bg-cyan-900/60 dark:text-cyan-300 dark:border-cyan-800/50'
                                : 'bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-500 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:border-slate-700'
                            }`}
                            aria-label={u.has_pin ? 'Quản lý PIN (đã cấp)' : 'Quản lý PIN (chưa cấp)'}
                          >
                            <KeySquare className="w-3.5 h-3.5" />
                          </button>
                        </Tooltip>
                      )}

                      {/* 3. Nút Gán quyền trực tiếp */}
                      {onGrantPermission && (
                        <button
                          onClick={() => onGrantPermission(u)}
                          className="p-1.5 qk7-ipad-action-icon rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-700 dark:bg-teal-950/40 dark:hover:bg-teal-900/70 dark:text-teal-300 dark:border-teal-800/50 transition cursor-pointer"
                          title="Gán quyền trực tiếp"
                        >
                          <Shield className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* 4. Nút Sửa thông tin: hồ sơ tài khoản tối cao chỉ chính chủ sửa được */}
                      {(!isProtectedUser(u.user_id) || u.user_id === user?.user_id) && (
                        <button
                          onClick={() => onEdit(u)}
                          className="p-1.5 qk7-ipad-action-icon bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-transparent rounded-lg transition-all cursor-pointer btn-tactile active:scale-95"
                          title="Sửa thông tin"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* 5. Nút Cập nhật tài khoản & mật khẩu */}
                      <button
                        onClick={() => onUpdateCredentials(u)}
                        className="p-1.5 qk7-ipad-action-icon bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 dark:bg-amber-900/40 dark:hover:bg-amber-900/70 dark:text-amber-300 dark:border-transparent rounded-lg transition-all cursor-pointer btn-tactile active:scale-95"
                        title="Cập nhật tài khoản & mật khẩu"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>

                      {/* 6. Nút Xóa */}
                      {canDeleteUser && (() => {
                        const needsApproval = !isAdminUser;
                        const tooltip = needsApproval
                          ? '⚠️ Yêu cầu quyền Admin để xóa — bấm để gửi yêu cầu phê duyệt'
                          : 'Xóa người dùng (đưa vào thùng rác)';

                        return (
                          <Tooltip title={tooltip} placement="top" arrow>
                            <button
                              type="button"
                              onClick={() => onDelete(u)}
                              aria-label={needsApproval ? 'Yêu cầu duyệt xóa người dùng' : 'Xóa người dùng'}
                              className={`
                                p-1.5 qk7-ipad-action-icon rounded-lg transition-all duration-200 cursor-pointer
                                btn-tactile active:scale-95
                                ${
                                  needsApproval
                                    ? 'bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-500 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-400 dark:border-slate-700 hover:text-amber-600 dark:hover:text-amber-400'
                                    : 'bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-rose-950/50 dark:hover:bg-rose-900/70 dark:text-rose-400 dark:border-transparent'
                                }
                              `}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </Tooltip>
                        );
                      })()}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Phân trang */}
      {!loading && users.length > 0 && (
        <div data-tour="adm-users-paging" className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 text-xs bg-slate-50/60 dark:bg-slate-900/60">
          <div className="text-slate-500 dark:text-slate-400">
            Hiển thị <span className="font-semibold text-slate-800 dark:text-slate-200">{(safeCurrentPage - 1) * pageSize + 1}</span> -{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-200">{Math.min(safeCurrentPage * pageSize, users.length)}</span> trên{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-200">{users.length}</span> quân nhân
          </div>
          <PaginationBar
            currentPage={safeCurrentPage}
            totalPages={totalPages}
            onPageChange={(page) => setCurrentPage(page)}
          />
        </div>
      )}
    </div>
  );
};