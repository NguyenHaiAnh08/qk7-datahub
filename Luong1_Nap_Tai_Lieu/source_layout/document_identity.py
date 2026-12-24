"""Document identity from printed evidence. / Định danh theo thông tin in trên văn bản."""
from datetime import date
import json
import re
from ..document_number import normalize
from .blocks import fold


def printed_date(text):
    match=re.search(r'\b(\d{1,2})(?:\s*thang\s*|[./-])(\d{1,2})(?:\s*nam\s*|[./-])(\d{4})\b',fold(text))
    if match:
        try:
            return date(*map(int,reversed(match.groups()))).isoformat()
        except ValueError:
            return None


def identify(paragraphs):
    """Distinguish dates by role and retain the contributing lines.
    Phân biệt ngày theo vai trò và giữ lại dòng nguồn.
    """
    result={}
    refs={}
    for p in paragraphs:
        role=p.get('block_role')
        if role not in ('document_title','subject','issuer','document_number','issued_place_date',
                        'event_date','presenter','signature_name','signed_at'):
            continue
        key={'document_title':'document_type','issued_place_date':'issued_at',
             'signature_name':'signer'}.get(role,role)
        value=p['text']
        if key=='document_number': value=normalize(value)
        if key in ('issued_at','signed_at','event_date'): value=printed_date(value)
        if key=='presenter': value=value.partition(':')[-1].strip()
        if not value or key in result and key not in ('issuer','subject'): continue
        result[key]=(result.get(key,'')+' '+value).strip()
        refs.setdefault(key,[]).extend(p['source_refs'])
    title=' '.join(result[k] for k in ('document_type','subject') if k in result)
    if not title:
        # Only consider a centered display before body text. / Chỉ xét tiêu đề căn giữa trước phần thân.
        from ..section_path import MARK
        first=next((p for p in paragraphs if not p.get('block_role')),None)
        if first and first.get('regions') and not MARK.match(first['text']):
            line=first['regions'][0]
            x,y,r,_=line['box']
            if (first['kind']=='heading' and y<.42 and abs(x+r-1)<.15
                    and len(first['text'].split())>=2 and (line.get('bold') or first['text'].isupper())):
                title=first['text']
                refs['title']=first['source_refs']
    if title:
        result.update(title=title,confidence='high' if 'subject' in result and 'document_type' in result else 'partial')
    if refs: result['source_refs']=refs
    return result


def record_identity(db,version,identity):
    """Refresh only generated aliases inside publication. / Chỉ thay bí danh tự sinh khi công bố."""
    metadata=json.loads(db.execute('SELECT metadata FROM versions WHERE id=?',(version,)).fetchone()[0] or '{}')
    old=metadata.get('document_identity',{})
    if not identity and not old: return
    aliases=metadata.get('aliases') or []
    if isinstance(aliases,str): aliases=[aliases]
    kept=[a for a in aliases if a not in old.get('generated_aliases',[])]
    added=[]
    for key in ('title','subject'):
        value=identity.get(key)
        if value and value not in kept and value not in added: added.append(value)
    metadata['aliases']=kept+added
    metadata['document_identity']=dict(identity,generated_aliases=added)
    db.execute('UPDATE versions SET metadata=? WHERE id=?',(json.dumps(metadata,ensure_ascii=False),version))
