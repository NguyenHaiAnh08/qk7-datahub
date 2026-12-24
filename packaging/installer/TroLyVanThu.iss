#define AppDir "Local_PDF_RAG_v4"
; Release version, same as packaging\VERSION. / Phiên bản phát hành, trùng packaging\VERSION.
#define AppVersion "4.1.0"
#ifndef PythonRuntime
  #define PythonRuntime AddBackslash(SourcePath) + "runtime"
#endif
#if !FileExists(AddBackslash(PythonRuntime) + "python.exe") || !DirExists(AddBackslash(PythonRuntime) + "Lib\site-packages")
  #error Runtime missing. From Local_PDF_RAG_v4 run: .venv\Scripts\python.exe packaging\installer\build.py --prepare-runtime
#endif
; App files staged by packaging\app_stage.py: bytecode only, plus the app.py starter. / Tệp app do packaging\app_stage.py dựng: chỉ bytecode, cộng app.py khởi động.
#ifndef AppStage
  #define AppStage AddBackslash(SourcePath) + "build-app"
#endif
#if !FileExists(AddBackslash(AppStage) + "app_main.pyc") || !FileExists(AddBackslash(AppStage) + "TroLyTriThucSo.exe")
  #error App stage missing. From Local_PDF_RAG_v4 run: .venv\Scripts\python.exe packaging\installer\build.py --prepare-runtime
#endif

[Setup]
AppId=TroLyVanThu-v4
AppName=Trợ lý Tri Thức Số
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\TroLyVanThu
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.19041
DisableProgramGroupPage=yes
OutputDir=dist
OutputBaseFilename=TroLyTriThucSo_setup_v{#AppVersion}
SetupIconFile=..\..\..\branding\logo_ban.ico
UninstallDisplayIcon={app}\{#AppDir}\TroLyTriThucSo.exe
UninstallDisplayName=Trợ lý Tri Thức Số
DiskSpanning=yes
; GitHub release assets must stay under 2 GiB each. / Mỗi tệp đính kèm bản phát hành GitHub phải dưới 2 GiB.
DiskSliceSize=2000000000
Compression=none
SolidCompression=no
SetupMutex=TroLyVanThuSetupV4

[Types]
Name: "standard"; Description: "Tiêu chuẩn (khuyến nghị)"
Name: "full"; Description: "Đầy đủ (thêm nhận dạng công thức và xác minh nguồn bằng LLM)"
Name: "custom"; Description: "Tự chọn"; Flags: iscustom

[Components]
Name: "main"; Description: "Chương trình và các model mặc định"; Types: standard full custom; Flags: fixed
Name: "oxr"; Description: "Nhận dạng công thức – OXR-1.0 (2,95 GB)"; Types: full

[Tasks]
Name: "desktopicon"; Description: "Tạo lối tắt trên màn hình chính"; GroupDescription: "Lối tắt:"

[InstallDelete]
; Launchers of older versions had the version in their name. / Trình khởi chạy bản cũ có số phiên bản trong tên.
Type: files; Name: "{app}\{#AppDir}\LocalPDFRAG-v*.exe"

[Files]
Source: "{#PythonRuntime}\*"; DestDir: "{app}\{#AppDir}\runtime"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\branding\*"; DestDir: "{app}\branding"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\*.dll"; DestDir: "{app}\tools\tesseract"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tesseract.exe"; DestDir: "{app}\tools\tesseract"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tessdata\eng.traineddata"; DestDir: "{app}\tools\tesseract\tessdata"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tessdata\vie.traineddata"; DestDir: "{app}\tools\tesseract\tessdata"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tessdata\osd.traineddata"; DestDir: "{app}\tools\tesseract\tessdata"; Flags: ignoreversion
#define AddModel(str Name) "Source: ""..\..\..\models\" + Name + "\*""; DestDir: ""{app}\models\" + Name + """; Excludes: "".cache,__pycache__,*.lock,*.incomplete""; Flags: recursesubdirs ignoreversion"
; Only default models; every model runs inside the app, no Ollama needed.
; Chỉ model mặc định; mọi model chạy trong ứng dụng, không cần Ollama.
{#AddModel("bge-reranker-v2-m3-int8")}
; Docling: Heron layout and TableFormer; the optional ONNX layout stays out. / Docling: Heron và TableFormer; bỏ bản bố cục ONNX tùy chọn.
Source: "..\..\..\models\docling\*"; DestDir: "{app}\models\docling"; Excludes: ".cache,__pycache__,*.lock,*.incomplete,docling-project--docling-layout-heron-onnx"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\models\OXR-1.0\*"; DestDir: "{app}\models\OXR-1.0"; Excludes: ".cache,__pycache__,*.lock,*.incomplete"; Components: oxr; Flags: recursesubdirs ignoreversion
{#AddModel("PaddleOCR-VL-1.6")}
; PaddleOCR-VL's loader requires the PP-DocLayoutV3 folder. / Bộ nạp PaddleOCR-VL cần thư mục PP-DocLayoutV3.
{#AddModel("PP-DocLayoutV3")}
{#AddModel("protonx-tc-v1.4")}
{#AddModel("qwen3.5-tokenizer")}
; llama-server runs qwen3.5:4b (answers, grammar review) and qwen3-embedding:0.6b; CPU build plus CUDA 12 (widest driver support).
; llama-server chạy qwen3.5:4b (trả lời, rà ngữ pháp) và qwen3-embedding:0.6b; bản CPU cộng CUDA 12 (hỗ trợ nhiều driver nhất).
Source: "..\..\..\models\gguf\qwen3.5-4b-Q4_K_M.gguf"; DestDir: "{app}\models\gguf"; Flags: ignoreversion
{#AddModel("Qwen3-Embedding-0.6B-GGUF")}
Source: "..\..\..\tools\llama.cpp\*"; DestDir: "{app}\tools\llama.cpp"; Excludes: "rocm_v7_1,vulkan,cuda_v13,llama-quantize.exe,*.log"; Flags: recursesubdirs ignoreversion
; App files come last: the runtime and model slices before them stay the same between app builds.
; Tệp app nằm cuối: các phần .bin chứa runtime và model phía trước không đổi giữa các lần dựng app.
; Launcher, VERSION (read by Settings > Update), every module as bytecode, web\* and LUAT_TRA_LOI.txt; no source, tests or data.
; Trình khởi chạy, VERSION (Cài đặt > Cập nhật đọc), mọi module dạng bytecode, web\* và LUAT_TRA_LOI.txt; không mã nguồn, test hay dữ liệu.
Source: "{#AppStage}\*"; DestDir: "{app}\{#AppDir}"; Flags: recursesubdirs ignoreversion
Source: "..\..\Luong1_Nap_Tai_Lieu\config.json"; DestDir: "{app}\{#AppDir}\Luong1_Nap_Tai_Lieu"; Flags: onlyifdoesntexist ignoreversion

[Icons]
Name: "{userprograms}\Trợ lý Tri Thức Số"; Filename: "{app}\{#AppDir}\TroLyTriThucSo.exe"; WorkingDir: "{app}\{#AppDir}"
Name: "{userprograms}\Gỡ cài đặt Trợ lý Tri Thức Số"; Filename: "{uninstallexe}"
Name: "{userdesktop}\Trợ lý Tri Thức Số"; Filename: "{app}\{#AppDir}\TroLyTriThucSo.exe"; WorkingDir: "{app}\{#AppDir}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppDir}\TroLyTriThucSo.exe"; Description: "Mở Trợ lý Tri Thức Số"; Flags: nowait postinstall skipifsilent

[Code]
var
  KeepData: Boolean;

{ Delete everything in Dir except the entry named Keep. / Xóa mọi thứ trong Dir trừ mục tên Keep. }
procedure DeleteAllExcept(const Dir, Keep: String);
var
  Found: TFindRec;
begin
  if FindFirst(Dir + '\*', Found) then
  try
    repeat
      if (Found.Name <> '.') and (Found.Name <> '..') and (CompareText(Found.Name, Keep) <> 0) then
      begin
        if Found.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
          DelTree(Dir + '\' + Found.Name, True, True, True)
        else
          DeleteFile(Dir + '\' + Found.Name);
      end;
    until not FindNext(Found);
  finally
    FindClose(Found);
  end;
end;

{ Ask about the library first; afterwards remove every leftover (caches, updates, logs, models). /
  Hỏi về thư viện trước; sau đó xóa mọi tệp còn sót (cache, bản cập nhật, nhật ký, model). }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Root: String;
begin
  Root := ExpandConstant('{app}');
  if CurUninstallStep = usUninstall then
  begin
    KeepData := True;
    if DirExists(Root + '\{#AppDir}\data') then
      KeepData := SuppressibleMsgBox('Xóa cả dữ liệu thư viện (tài liệu đã nạp, chỉ mục, lịch sử hỏi đáp)?' + #13#10 +
        'Chọn "No" để giữ lại cho lần cài sau. Dữ liệu đã xóa không lấy lại được.',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) <> IDYES;
  end;
  if CurUninstallStep = usPostUninstall then
  begin
    if KeepData and DirExists(Root + '\{#AppDir}\data') then
    begin
      DeleteAllExcept(Root, '{#AppDir}');
      DeleteAllExcept(Root + '\{#AppDir}', 'data');
    end
    else
      DelTree(Root, True, True, True);
  end;
end;

