/* ═══════════════════════════════════════════════════════════════════
   THƯ VIỆN SỐ — GIAI ĐOẠN 4: Lượt đọc, Yêu thích & Kẹp trang (Bookmark)
   Bản chạy tay (SSMS) của backend/migrations/add_library_engagement.cjs
   • Chỉ THÊM cột/bảng mới, KHÔNG chỉnh sửa các bảng hệ thống cũ.
   • Idempotent: chạy nhiều lần an toàn; có lỗi tự hoàn tác toàn bộ.
   • Chạy xong: khởi động lại backend để kích hoạt ngay.
   ═══════════════════════════════════════════════════════════════════ */
USE QK7_ThuVienSo;
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRANSACTION;

/* ── 1. Bổ sung cột lượt đọc trên LIBRARY_ITEM ─────────────────── */
IF COL_LENGTH('LIBRARY_ITEM', 'view_count') IS NULL
BEGIN
    ALTER TABLE LIBRARY_ITEM
        ADD view_count INT NOT NULL
            CONSTRAINT DF_LIBITEM_VIEWS DEFAULT 0
            CONSTRAINT CK_LIBITEM_VIEWS CHECK (view_count >= 0);
END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_LIBRARY_ITEM_VIEWS'
      AND object_id = OBJECT_ID('LIBRARY_ITEM')
)
    CREATE INDEX IX_LIBRARY_ITEM_VIEWS
        ON LIBRARY_ITEM(view_count DESC);

/* ── 2. Bảng LIBRARY_FAVORITE (Yêu thích / Tủ sách cá nhân) ─────── */
IF OBJECT_ID('LIBRARY_FAVORITE') IS NULL
BEGIN
    CREATE TABLE LIBRARY_FAVORITE (
        user_id    VARCHAR(50) NOT NULL
                   CONSTRAINT FK_LIBFAV_USER REFERENCES [USER](user_id) ON DELETE CASCADE,
        file_id    VARCHAR(50) NOT NULL
                   CONSTRAINT FK_LIBFAV_DOC  REFERENCES DOCUMENT(file_id) ON DELETE CASCADE,
        created_at DATETIME    NOT NULL
                   CONSTRAINT DF_LIBFAV_CREATED DEFAULT GETDATE(),

        CONSTRAINT PK_LIBRARY_FAVORITE PRIMARY KEY (user_id, file_id)
    );

    CREATE INDEX IX_LIBRARY_FAVORITE_FILE
        ON LIBRARY_FAVORITE(file_id);

    CREATE INDEX IX_LIBRARY_FAVORITE_USER_RECENT
        ON LIBRARY_FAVORITE(user_id, created_at DESC);
END;

/* ── 3. Bảng LIBRARY_BOOKMARK (Kẹp trang có ghi chú trong sách) ─── */
IF OBJECT_ID('LIBRARY_BOOKMARK') IS NULL
BEGIN
    CREATE TABLE LIBRARY_BOOKMARK (
        bookmark_id INT IDENTITY(1,1) NOT NULL
                    CONSTRAINT PK_LIBRARY_BOOKMARK PRIMARY KEY,
        user_id     VARCHAR(50)   NOT NULL
                    CONSTRAINT FK_LIBBM_USER REFERENCES [USER](user_id) ON DELETE CASCADE,
        file_id     VARCHAR(50)   NOT NULL
                    CONSTRAINT FK_LIBBM_DOC  REFERENCES DOCUMENT(file_id) ON DELETE CASCADE,
        page_number INT           NOT NULL
                    CONSTRAINT CK_LIBBM_PAGE CHECK (page_number >= 1),
        note        NVARCHAR(300) NULL,
        created_at  DATETIME      NOT NULL
                    CONSTRAINT DF_LIBBM_CREATED DEFAULT GETDATE(),
        updated_at  DATETIME      NOT NULL
                    CONSTRAINT DF_LIBBM_UPDATED DEFAULT GETDATE(),

        CONSTRAINT UQ_LIBRARY_BOOKMARK_USER_FILE_PAGE UNIQUE (user_id, file_id, page_number)
    );

    CREATE INDEX IX_LIBRARY_BOOKMARK_USER_FILE
        ON LIBRARY_BOOKMARK(user_id, file_id, page_number ASC);
END;

COMMIT TRANSACTION;

/* ── 4. Kiểm tra kết quả (mong đợi: co_view_count = 1, so_bang_moi = 2) ── */
SELECT
    CASE WHEN COL_LENGTH('LIBRARY_ITEM', 'view_count') IS NOT NULL THEN 1 ELSE 0 END AS co_view_count,
    (SELECT COUNT(*) FROM sys.tables WHERE name IN ('LIBRARY_FAVORITE', 'LIBRARY_BOOKMARK')) AS so_bang_moi;
GO
