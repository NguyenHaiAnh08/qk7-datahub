"""Recognize structural labels before sentence splitting. / Nhận diện mục trước khi tách câu."""
import re
from ..section_path import DOTTED_ITEM, MARK

SALUTATION = re.compile(r'^(?:kính\s+)?thưa\b',re.I)
CODE = re.compile(r'^[A-ZĐ0-9]+(?:[/-][A-ZĐ0-9]+)+$')
LEAD = re.compile(r'^(?:[-–]\s*)?Về\s+[^:.!?]+:')


def display(text, region):
    """Reject greetings and inline emphasis. / Loại lời chào và chữ nhấn giữa câu."""
    if SALUTATION.match(text) or CODE.fullmatch(text) or not text[:1].isupper():
        return False
    if text.endswith(('.',',','!',';',':','?')) or len(text.split())>24:
        return False
    if text.isupper():
        return True
    x,y,r,_=region['box']
    return (not region.get('after_title') and region.get('page')==1 and y<.42 and abs(x+r-1)<.15 and region.get('bold')
            and not region.get('italic') and region.get('emphasized_prefix','').strip() in ('',text))


def label(text, region):
    """Return the printed heading or inline lead. / Lấy tiêu đề hoặc phần dẫn in trên dòng."""
    mark = MARK.match(text)
    explicit = region.get('kind') in ('title','heading','section_header')
    prefix = region.get('emphasized_prefix','')
    if not text.startswith(prefix):
        prefix = ''
    lead = LEAD.match(text)
    if lead:
        return lead[0]
    if not mark and not explicit:
        if not display(text,region) or not (region.get('bold') or region.get('page')==1):
            return None
    if SALUTATION.match(text) or CODE.fullmatch(text):
        return None
    # Keep an inline item distinct from its siblings, including when the space is missing.
    # Giữ nhãn của từng ý kể cả khi thiếu khoảng trắng sau dấu chấm.
    numbered=DOTTED_ITEM.match(text)
    if numbered and not explicit:
        return numbered[0]
    if mark and re.match(r'^(?:chương|điều|khoản|điểm)\b',text,re.I):
        if re.search(r';\s*(?:chương|điều|khoản|điểm)\b',text,re.I):
            return None
    if mark and re.match(r'^thứ\s+',text,re.I) and not re.search(r'[,.:]\s*về\b',text,re.I):
        return None
    if mark and text.startswith('(') and not (region.get('bold') or prefix or explicit):
        return None
    if prefix and len(prefix)<len(text) and (prefix.endswith(':') or mark and len(prefix)>mark.end()):
        return prefix
    if mark:
        tail = text[mark.end():].strip()
        if re.match(r'^(?:điều|khoản|điểm)\b',text,re.I) and re.match(r'^(?:của|tại|theo|được|quy định tại)\b',tail,re.I):
            return None
        if ':' in tail and not tail.endswith(':'):
            return text[:text.index(':',mark.end())+1]
        if not explicit and not region.get('bold') and (len(tail.split())>20 or re.search(r'[;.!?](?:\s|$)',tail)):
            return mark[0] if re.match(r'^(điều|chương|mục|phần)\b',text,re.I) else None
    return text


def continues(a,b):
    """Require visual continuity and no new marker. / Chỉ nối dòng cùng bố cục, không có số mục mới."""
    if a['kind']!='heading' or b.get('contains_formula') or MARK.match(b['text']) or SALUTATION.match(b['text']) or LEAD.match(b['text']):
        return False
    if a['text'].endswith((':',';','?','!')) or b['text'].startswith(('-','•','–')):
        return False
    left,right=a['regions'][-1],b['regions'][0]
    x,y,r,z=left['box']
    X,Y,R,Z=right['box']
    height=max(z-y,Z-Y)
    if not (-.35*height<=Y-z<=.85*height and (abs(x-X)<.12 or abs(x+r-X-R)<.08)):
        return False
    if left.get('font_size') and right.get('font_size') and abs(left['font_size']/right['font_size']-1)>.15:
        return False
    if left.get('columns') and min(r,R)<=max(x,X): return False
    if inline_end(left,right): return True
    if left['text'].endswith('-') and CODE.fullmatch(right['text']): return True
    both=left.get('bold') and right.get('bold')
    if both and bool(left.get('italic'))!=bool(right.get('italic')): return False
    if not left.get('bold') and left.get('block_id') is not None and left.get('block_id')==right.get('block_id'):
        if right['text'][:1].islower() and not left['text'].endswith('.'): return True
    bare=MARK.fullmatch(a['text'])
    wrapped=left['text'].endswith((' và',' của',' về',' cho',' VÀ',' CỦA',' VỀ',' CHO'))
    if left.get('bold') and right.get('bold') is False and not bare: return False
    return bool((both and (not left['text'].isupper() or right['text'].isupper() or right['text'].split('(')[0].strip().isupper()))
                or (bare or left['text'].isupper()) and right['text'].isupper()
                or wrapped and right['text'][:1].islower())


def inline_end(left,right):
    """A bold heading may end halfway through the next line.
    Chữ đậm của tiêu đề có thể kết thúc giữa dòng tiếp theo.
    """
    prefix=right.get('emphasized_prefix','').strip()
    text=right['text'].strip()
    if (left.get('bold') and prefix and prefix!=text and text.startswith(prefix)
            and prefix[:1].islower() and not left['text'].rstrip().endswith(('.','!','?',':',';'))):
        return prefix
    return ''
