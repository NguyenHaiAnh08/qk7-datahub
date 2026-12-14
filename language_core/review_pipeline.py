"""Run V5 headlessly; persist source-bound suggestions, not rewritten documents. / Chạy V5 không giao diện; lưu gợi ý gắn nguồn, không viết lại tài liệu."""
from dataclasses import asdict, replace
from pathlib import Path
from threading import Event
import hashlib
import json
import re
import sqlite3
from contextlib import closing

from .document_types import Document, Part
from .engine import Scanner, check_model, request_ollama
from .engine_edits import Edit
from .grammar_checks import POLICY_VERSION, paragraph_edit, validate_grammar, expand_insertion, changed_spans
from .grammar_review import review_candidates
from .model_names import MODEL_DIRS
from .repetition_detector import repeated_edits
from .word_mapping import verified_offset


def dictionary_snapshot(path):
    """Reuse the V5 dictionary schema read-only; drop contradictory corrections. / Đọc schema từ điển V5 ở chế độ chỉ đọc, loại sửa đổi mâu thuẫn."""
    if not path:
        return (), ()
    path=Path(path).resolve()
    if not path.is_file():
        raise FileNotFoundError('LANGUAGE_DICTIONARY_NOT_FOUND')
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as db:
        tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        pairs=list(db.execute('SELECT original,replacement FROM corrections ORDER BY original,replacement')) if 'corrections' in tables else []
        accepted=tuple(r[0] for r in db.execute('SELECT term FROM accepted ORDER BY term')) if 'accepted' in tables else ()
    grouped={}
    for original,replacement in pairs:
        grouped.setdefault(original,set()).add(replacement)
    return tuple((a,next(iter(b))) for a,b in grouped.items() if len(b)==1 and a not in accepted),accepted


class LocalBackend:
    """Reuse one CPU model; ProtonX can use the existing RAG shared runtime. / Dùng lại một model CPU; ProtonX dùng được runtime RAG chung."""
    def __init__(self, models, config):
        self.models=Path(models)
        self.config=config
        self.current=None
        self.backend=None
        self.degraded=False

    def correct(self, model, texts, cancelled):
        if cancelled.is_set():
            return None
        if model=='protonx':
            from model_services.model_client import available, call
            from language_core.spelling_worker import corrected
            if available():
                return call('protonx',texts)
            return corrected(self.models/self.config.get('protonx_model',MODEL_DIRS[model]),texts)
        # Other V5 checkpoints use the original bounded inference implementation. / Checkpoint V5 khác dùng suy luận giới hạn hiện có.
        from .spelling_worker import load
        path=self.models/MODEL_DIRS[model]
        if not (path/'config.json').is_file():
            raise FileNotFoundError('LANGUAGE_CHECKPOINT_NOT_FOUND')
        if self.current!=model:
            self.current=None
            self.backend=None
            self.backend=load(model,str(path))
            self.current=model
        output, limits=self.backend(texts)
        if any(limits.values()):
            self.degraded=True
        return output


def _protected_change(original, suggestion, accepted):
    # Guard administrative identifiers and explicit protected terms before storing a proposal. / Bảo vệ mã hành chính và thuật ngữ đã khóa trước khi lưu đề xuất.
    from storage.source_records import protected
    if protected(original)!=protected(suggestion):
        return True
    return any(term in original and term not in suggestion for term in accepted)


def _issue(text, edit, refs, method, status):
    if verified_offset(text,edit.original,edit.start) is None:
        return None
    start,end=edit.start,edit.start+len(edit.original)
    digest=hashlib.sha256(text.encode('utf-8')).hexdigest()
    # Store full source interval and keep display anchors separate from the edit. / Lưu đầy đủ vùng nguồn, tách neo hiển thị khỏi phần sửa.
    source_refs=[r for r in refs if r['start']<end and r['end']>start]
    anchor=expand_insertion(text,edit) if edit.kind=='thieu_tu' else edit
    anchor=anchor or edit
    delta=(changed_spans(edit.original,edit.suggestion) if edit.kind=='thieu_tu' else
           changed_spans(edit.suggestion,edit.original) if edit.kind=='thua_tu' else ())
    return dict(asdict(edit), end=end, method=method, status=status,
                display_anchor=dict(start=anchor.start,end=anchor.start+len(anchor.original),original=anchor.original,suggestion=anchor.suggestion),
                changed_token_spans=delta,
                source_verified=False, paragraph_sha256=digest, source_refs=source_refs,
                issue_id=hashlib.sha256(json.dumps([digest,refs,start,edit.original,edit.suggestion],
                           ensure_ascii=False,sort_keys=True).encode()).hexdigest(), policy=POLICY_VERSION)


def needs_review(paragraph, rule_issues, glossary=()):
    """Select suspicious text without treating all OCR text as erroneous. / Chọn chữ đáng nghi, không coi mọi chữ OCR là lỗi."""
    text=paragraph['text']
    if rule_issues or '\ufffd' in text or re.search(r'[\u0000-\u0008]',text):
        return True
    if any(original in text for original,_ in glossary):
        return True
    return any(r.get('pending') or r.get('unresolved_words') or
               (r.get('origin')!='native' and r.get('score',1)<.88)
               for r in paragraph.get('regions',[]))


def recognized_text(paragraph):
    """Text read by OCR/AI or an unreliable layer, where words can be dropped. / Chữ đọc bằng OCR/AI hoặc lớp chữ kém tin cậy, nơi có thể rơi chữ."""
    return any(r.get('origin')!='native' or r.get('score',1)<.88 or r.get('pending') or r.get('unresolved_words')
               for r in paragraph.get('regions',[]))

class LanguageReview:
    """Batch V5 suggestions across a page; no automatic correction is permitted. / Gom gợi ý V5 theo trang; không tự động sửa."""
    def __init__(self, config, models, dictionary=None):
        self.config=config
        self.options=config.get('language_review',{})
        self.mode=self.options.get('mode','rules')
        self.profile=str(config.get("processing_profile","balanced")).lower()
        if self.profile not in {"fast","balanced","deep"}:
            raise ValueError("INVALID_PROCESSING_PROFILE")
        if self.profile=="fast" and not self.options.get("require_model"):
            self.mode="rules"
        if self.mode not in ('off','rules','auto','ollama','local'):
            raise ValueError('INVALID_LANGUAGE_REVIEW_MODE')
        self.glossary,self.accepted=dictionary if dictionary is not None else dictionary_snapshot(self.options.get('dictionary_path'))
        self.scanner=Scanner()
        self.local=LocalBackend(models,config)
        self.unavailable={} 
        self.cancelled=Event()
        self.model=self.options.get('grammar_model','qwen3.5:4b')
        self.spell=self.options.get('spelling_model','protonx')
        self.missing=self.options.get('missing_model','ollama')
        if self.spell not in ('off','ollama','protonx','nom','bartpho') or self.missing not in ('off','ollama','vit5'):
            raise ValueError('INVALID_LANGUAGE_MODEL')
        if self.mode=='ollama':
            self.spell=self.missing='ollama'
        # Retain the existing Dev Mode switch for spelling correction. / Giữ công tắc sửa chính tả trong chế độ Dev hiện có.
        if config.get('dev_models',{}).get('correction')=='off':
            self.spell='off'
        if self.mode=='local' and (self.spell=='ollama' or self.missing=='ollama'):
            raise ValueError('LOCAL_REVIEW_REQUIRES_LOCAL_MODEL_CHOICES')

    def _run(self, parts, model, *, missing_only=False, spelling_only=False, corrector=None, reviewer=None):
        document=Document('RAG document','headless',tuple(parts))
        latest=[]
        def publish(_done,_total,rows,_keys):
            from ingestion_services.flow_metrics import progress
            latest[:]=rows
            progress("review_batch",_done,_total,unit="segment",model=model)
        self.scanner.scan(document,model,self.cancelled,publish,self.glossary,self.accepted,
                          missing_only=missing_only,spelling_only=spelling_only,
                          corrector=corrector,spelling_reviewer=reviewer)
        return latest

    def review(self, paragraphs):
        """Attach suggestions and quality status to non-table paragraph records. / Gắn gợi ý và trạng thái chất lượng vào đoạn ngoài bảng."""
        from ingestion_services.flow_metrics import stage, report
        if self.mode=='off':
            for p in paragraphs: p['review_status']='DISABLED'
            return
        by_id={p['id']:p for p in paragraphs if p['kind']=='paragraph' and p['text'].strip()}
        found={key:[] for key in by_id}
        for key,p in by_id.items():
            for edit in repeated_edits(p['text']):
                if not _protected_change(edit.original,edit.suggestion,self.accepted):
                    found[key].append((edit,'tandem_rule','SUGGESTION_ONLY'))
            p['review_status']='RULES_ONLY'
        # Review OCR-derived text or explicit opt-in for native paragraphs. / Rà chữ OCR hoặc đoạn native được bật rà rõ ràng.
        parts=[Part(key,p['text'],paragraph=i+1) for i,(key,p) in enumerate(by_id.items())
               if self.profile=='deep' or self.options.get('review_all',False) or needs_review(p,found[key],self.glossary)]
        failures=[]
        # Extraction cannot drop words from an exact native layer, so the costly missing-word pass only reads recognized text. / Trích lớp chữ native chính xác không làm rơi chữ, nên lượt tìm thiếu chữ tốn kém chỉ đọc chữ nhận dạng.
        missing_parts=parts if (self.options.get('llm_scope','all')=='all' or self.profile=='deep'
                                or self.options.get('review_all',False)) else [
            part for part in parts if recognized_text(by_id[part.location])]
        if self.mode not in ('off','rules') and parts:
            jobs=[]
            if self.spell=='ollama' and self.missing=='ollama':
                jobs.append((self.model,False,False,None,None))
            else:
                if self.spell!='off':
                    jobs.append((self.model if self.spell=='ollama' else self.spell,False,True,
                                 None if self.spell=='ollama' else self.local,
                                 self.model if self.mode=='auto' and self.spell!='ollama' else None))
                if self.missing!='off':
                    jobs.append((self.model if self.missing=='ollama' else self.missing,True,False,
                                 None if self.missing=='ollama' else self.local,None))
            def schedule_fallback(model,missing,spelling):
                # Preserve V5's local ViT5 fallback when the Ollama grammar model is absent. / Giữ dự phòng ViT5 cục bộ của V5 khi thiếu model ngữ pháp Ollama.
                if (self.mode=='auto' and model==self.model and (missing or not spelling)
                        and (self.local.models/MODEL_DIRS['vit5']/'config.json').is_file()
                        and not any(job[0]=='vit5' for job in jobs)):
                    jobs.append(('vit5',True,False,self.local,None))
            for model,missing,spelling,corrector,reviewer in jobs:
                job_parts=missing_parts if missing else parts
                if not job_parts:
                    continue
                if model in self.unavailable:
                    failures.append(self.unavailable[model])
                    schedule_fallback(model,missing,spelling)
                    continue
                try:
                    from ingestion_services.flow_metrics import position
                    with position(model=model), stage('V5 language review'):
                        rows=self._run(job_parts,model,missing_only=missing,spelling_only=spelling,
                                       corrector=corrector,reviewer=reviewer)
                    if self.scanner.last_review_degraded:
                        failures.append('SEMANTIC_REVIEW_DEGRADED')
                    for part,edit in rows:
                        p=by_id[part.location]
                        absolute=paragraph_edit(part,p['text'],edit) if edit.kind!='chinh_ta' else replace(edit,start=part.offset+edit.start) if edit.start is not None else None
                        if absolute and not _protected_change(absolute.original,absolute.suggestion,self.accepted):
                            found[part.location].append((absolute,model,'SUGGESTION_ONLY'))
                except Exception as exc:
                    # Never log model responses or document text. Keep rule-only proposals. / Không log đầu ra model hay nội dung tài liệu; giữ đề xuất theo quy tắc.
                    failures.append(type(exc).__name__)
                    self.unavailable[model]=type(exc).__name__
                    schedule_fallback(model,missing,spelling)
            if self.local.degraded:
                failures.append('MODEL_TOKEN_LIMIT')
            for part in parts:
                by_id[part.location]['review_status']='REVIEW_DEGRADED' if failures else ('MODEL_REVIEW_ATTEMPTED' if jobs else 'RULES_ONLY')
            if failures and self.options.get('require_model',False):
                raise RuntimeError('LANGUAGE_REVIEW_UNAVAILABLE:'+','.join(sorted(set(failures))))
        for key,p in by_id.items():
            dedup={}
            for edit,method,status in found[key]:
                issue=_issue(p['text'],edit,p['source_refs'],method,status)
                if issue:
                    dedup.setdefault(issue['issue_id'],issue)
            p['linguistic_issues']=list(dedup.values())
        report('V5 language review',{'paragraphs':len(by_id),'reviewed':len(parts),'missing_word_reviewed':len(missing_parts),
                                     'proposals':sum(len(p.get('linguistic_issues',[])) for p in by_id.values()),
                                     'degraded':bool(failures)})
