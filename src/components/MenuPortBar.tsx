import { useRef } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';

interface MenuPortBarProps {
  label: string;
  onExportCsv: () => void;
  onDownloadTemplate?: () => void;
  onImportFile?: (file: File) => void;
  onExportJson?: () => void;
}

export function MenuPortBar({
  label,
  onExportCsv,
  onDownloadTemplate,
  onImportFile,
  onExportJson,
}: MenuPortBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onExportCsv}
        className="h-9 px-3 rounded-xl border border-[#D4D8D1] bg-white text-[12px] font-semibold text-[#141715] hover:bg-[#F2F4F1] inline-flex items-center gap-1.5 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Ekspor {label} (CSV)</span>
      </button>

      {onDownloadTemplate && (
        <button
          type="button"
          onClick={onDownloadTemplate}
          className="h-9 px-3 rounded-xl border border-[#D4D8D1] bg-white text-[12px] font-semibold text-[#374151] hover:bg-[#F2F4F1] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>Template CSV</span>
        </button>
      )}

      {onImportFile && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,text/csv,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3 rounded-xl bg-[#1B4332] text-white text-[12px] font-semibold hover:opacity-95 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Impor CSV/JSON</span>
          </button>
        </>
      )}

      {onExportJson && (
        <button
          type="button"
          onClick={onExportJson}
          className="h-9 px-3 rounded-xl border border-[#D4D8D1] bg-white text-[12px] font-semibold text-[#374151] hover:bg-[#F2F4F1] cursor-pointer"
        >
          Backup JSON
        </button>
      )}
    </div>
  );
}
