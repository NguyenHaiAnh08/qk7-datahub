// backend/migrations/add_library_engagement.cjs
// ═══════════════════════════════════════════════════════════════════════
// THƯ VIỆN SỐ — GIAI ĐOẠN 4: Lượt đọc, Yêu thích & Kẹp trang (Bookmark)
//
// Chỉ THÊM mới, KHÔNG chỉnh sửa bảng cũ:
//   LIBRARY_ITEM.view_count — bộ đếm lượt mở đọc tài liệu thư viện
//   LIBRARY_FAVORITE        — tủ sách yêu thích theo từng tài khoản (PK user_id, file_id)
//   LIBRARY_BOOKMARK        — kẹp trang có ghi chú trong sách (UNIQUE user_id, file_id, page_number)
//
// Chạy:  node backend/migrations/add_library_engagement.cjs
// IDEMPOTENT: chạy nhiều lần an toàn; có lỗi tự hoàn tác toàn bộ.
// ═══════════════════════════════════════════════════════════════════════
const path = require('path');
require('dotenv').config({
  path: [path.join(__dirname, '..', '..', '.env'), path.join(__dirname, '..', '.env')],
});
const { getPool, closePool, sql } = require('../src/db');

(async () => {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  const q = () => new sql.Request(tx);
  try {
    // Đảm bảo bảng LIBRARY_ITEM đã tồn tại trước khi thêm cột
    const base = await q().query("SELECT OBJECT_ID('LIBRARY_ITEM') AS id");
    if (!base.recordset[0]?.id) {
      throw new Error('Chưa có bảng LIBRARY_ITEM. Hãy chạy trước: node backend/migrations/create_library_module.cjs');
    }

    // 1. Cột LIBRARY_ITEM.view_count + Index
    const col = await q().query("SELECT COL_LENGTH('LIBRARY_ITEM', 'view_count') AS n");
    if (col.recordset[0].n === null) {
      await q().batch(`
        ALTER TABLE LIBRARY_ITEM
          ADD view_count INT NOT NULL
              CONSTRAINT DF_LIBITEM_VIEWS DEFAULT 0
              CONSTRAINT CK_LIBITEM_VIEWS CHECK (view_count >= 0)
      `);
      console.log('+ Thêm cột LIBRARY_ITEM.view_count');
    } else {
      console.log('= Cột LIBRARY_ITEM.view_count đã có');
    }

    const idxView = await q().query(
      "SELECT 1 AS ok FROM sys.indexes WHERE name = 'IX_LIBRARY_ITEM_VIEWS' AND object_id = OBJECT_ID('LIBRARY_ITEM')"
    );
    if (!idxView.recordset.length) {
      await q().batch('CREATE INDEX IX_LIBRARY_ITEM_VIEWS ON LIBRARY_ITEM(view_count DESC)');
      console.log('+ Tạo chỉ mục IX_LIBRARY_ITEM_VIEWS');
    }

    // 2. Bảng LIBRARY_FAVORITE
    const fav = await q().query("SELECT OBJECT_ID('LIBRARY_FAVORITE') AS id");
    if (!fav.recordset[0].id) {
      await q().batch(`
        CREATE TABLE LIBRARY_FAVORITE (
          user_id    VARCHAR(50) NOT NULL
                     CONSTRAINT FK_LIBFAV_USER REFERENCES [USER](user_id) ON DELETE CASCADE,
          file_id    VARCHAR(50) NOT NULL
                     CONSTRAINT FK_LIBFAV_DOC  REFERENCES DOCUMENT(file_id) ON DELETE CASCADE,
          created_at DATETIME    NOT NULL
                     CONSTRAINT DF_LIBFAV_CREATED DEFAULT GETDATE(),
          CONSTRAINT PK_LIBRARY_FAVORITE PRIMARY KEY (user_id, file_id)
        );
        CREATE INDEX IX_LIBRARY_FAVORITE_FILE ON LIBRARY_FAVORITE(file_id);
        CREATE INDEX IX_LIBRARY_FAVORITE_USER_RECENT ON LIBRARY_FAVORITE(user_id, created_at DESC);
      `);
      console.log('+ Tạo bảng LIBRARY_FAVORITE');
    } else {
      console.log('= Bảng LIBRARY_FAVORITE đã có');
    }

    // 3. Bảng LIBRARY_BOOKMARK
    const bm = await q().query("SELECT OBJECT_ID('LIBRARY_BOOKMARK') AS id");
    if (!bm.recordset[0].id) {
      await q().batch(`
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
        CREATE INDEX IX_LIBRARY_BOOKMARK_USER_FILE ON LIBRARY_BOOKMARK(user_id, file_id, page_number ASC);
      `);
      console.log('+ Tạo bảng LIBRARY_BOOKMARK');
    } else {
      console.log('= Bảng LIBRARY_BOOKMARK đã có');
    }

    await tx.commit();
    console.log('XONG. CSDL Thư viện số Giai đoạn 4 đã sẵn sàng.');
  } catch (e) {
    await tx.rollback();
    console.error('LỖI, đã hoàn tác toàn bộ:', e.message);
    process.exitCode = 1;
  }
  await closePool();
})();
