#define AppDir "Local_PDF_RAG_v4"
; Release version, same as packaging\VERSION. / Phiên bản phát hành, trùng packaging\VERSION.
#define AppVersion "4.0.1"
#ifndef PythonRuntime
  #define PythonRuntime AddBackslash(SourcePath) + "runtime"
#endif
#if !FileExists(AddBackslash(PythonRuntime) + "python.exe") || !DirExists(AddBackslash(PythonRuntime) + "Lib\site-packages")
  #error Runtime missing. From Local_PDF_RAG_v4 run: .venv\Scripts\python.exe packaging\installer\build.py --prepare-runtime
#endif

[Setup]
AppId=TroLyVanThu-v4
AppName=Trợ lý văn thư
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\TroLyVanThu
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.19041
DisableProgramGroupPage=yes
OutputDir=dist
OutputBaseFilename=TroLyVanThu_setup_v{#AppVersion}
SetupIconFile=..\..\..\branding\logo.ico
UninstallDisplayIcon={app}\{#AppDir}\LocalPDFRAG-v{#AppVersion}.exe
DiskSpanning=yes
DiskSliceSize=max
Compression=none
SolidCompression=no
SetupMutex=TroLyVanThuSetupV4

[Dirs]
Name: "{app}\{#AppDir}\data"; Flags: uninsneveruninstall

[Files]
Source: "..\..\LocalPDFRAG-v{#AppVersion}.exe"; DestDir: "{app}\{#AppDir}"; Flags: ignoreversion
; Every application module, packages included; build tools, tests and data stay out.
; Mọi module ứng dụng, kể cả các gói con; công cụ build, test và dữ liệu không được chép.
Source: "..\..\*.py"; DestDir: "{app}\{#AppDir}"; Excludes: "\tests\*,\tools\*,\installer\*,\pyinstaller\*,\packaging\*,\.venv\*,\.claude\*,\.archify\*,\data\*,__pycache__,vision_backup.py"; Flags: recursesubdirs ignoreversion
Source: "..\..\web\*"; DestDir: "{app}\{#AppDir}\web"; Flags: recursesubdirs ignoreversion
Source: "..\..\Luong1_Nap_Tai_Lieu\config.json"; DestDir: "{app}\{#AppDir}\Luong1_Nap_Tai_Lieu"; Flags: onlyifdoesntexist ignoreversion
Source: "..\..\Luong2_Truy_Van\LUAT_TRA_LOI.txt"; DestDir: "{app}\{#AppDir}\Luong2_Truy_Van"; Flags: ignoreversion
Source: "{#PythonRuntime}\*"; DestDir: "{app}\{#AppDir}\runtime"; Flags: recursesubdirs ignoreversion
Source: "..\..\..\branding\*"; DestDir: "{app}\branding"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\*.dll"; DestDir: "{app}\tools\tesseract"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tesseract.exe"; DestDir: "{app}\tools\tesseract"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tessdata\eng.traineddata"; DestDir: "{app}\tools\tesseract\tessdata"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tessdata\vie.traineddata"; DestDir: "{app}\tools\tesseract\tessdata"; Flags: ignoreversion
Source: "..\..\..\tools\tesseract\tessdata\osd.traineddata"; DestDir: "{app}\tools\tesseract\tessdata"; Flags: ignoreversion
#define AddModel(str Name) "Source: ""..\..\..\models\" + Name + "\*""; DestDir: ""{app}\models\" + Name + """; Excludes: "".cache,__pycache__,*.lock,*.incomplete""; Flags: recursesubdirs ignoreversion"
{#AddModel("bge-reranker-v2-m3")}
{#AddModel("docling")}
{#AddModel("OvisOCR2")}
{#AddModel("OXR-1.0")}
{#AddModel("PaddleOCR-VL-1.6")}
{#AddModel("paddleocr_detection")}
{#AddModel("paddleocr_recognition")}
{#AddModel("PP-DocLayoutV3")}
{#AddModel("protonx-tc-v1.4")}
{#AddModel("Qwen3-Embedding-0.6B")}
{#AddModel("qwen3.5-tokenizer")}

[Icons]
Name: "{userprograms}\Trợ lý văn thư"; Filename: "{app}\{#AppDir}\LocalPDFRAG-v{#AppVersion}.exe"; WorkingDir: "{app}\{#AppDir}"

[Run]
Filename: "{app}\{#AppDir}\LocalPDFRAG-v{#AppVersion}.exe"; Description: "Mở Trợ lý văn thư"; Flags: nowait postinstall skipifsilent
