"""Administrative layout roles / Vai trò bố cục văn bản hành chính."""
import re
import unicodedata
from storage.source_records import compact, union_box, stable_id, valid_box, intersection, area

LABELS = {
    'issuer': 'Cơ quan ban hành', 'national_heading': 'Quốc hiệu / tiêu đề Đảng',
    'motto': 'Tiêu ngữ', 'document_number': 'Số / ký hiệu', 'issued_place_date': 'Địa danh, ngày tháng',
    'document_title': 'Tên loại văn bản', 'subject': 'Trích yếu', 'recipients': 'Nơi nhận',
    'notes': 'Ghi chú', 'addressee': 'Kính gửi', 'signature': 'Khối chữ ký', 'header_left': 'Đầu trang trái',
    'header_right': 'Đầu trang phải', 'signature_name': 'Họ tên người ký',
    'event_date':'Ngày sự kiện', 'signed_at':'Ngày ký', 'presenter':'Người trình bày',
}


def fold(text):
    """Fold only for role detection / Bỏ dấu chỉ để nhận diện vai trò."""
    return ' '.join(''.join(c for c in unicodedata.normalize('NFD', text.casefold())
                            if not unicodedata.combining(c)).replace('đ', 'd').split())


def split_wide_lines(items, page_size=None):
    """Split only proven word gaps / Chỉ tách khoảng trắng lớn có tọa độ từ."""
    result = []
    aspect = page_size[1] / page_size[0] if page_size else 1.4
    for item in items:
        words = item.get('word_boxes') or []
        if (item.get('kind') in ('table', 'formula') or len(words) < 2
                or any(not valid_box(w.get('box')) for w in words)
                or compact(' '.join(w['text'] for w in words)) != compact(item['text'])):
            result.append(item)
            continue
        groups = [[words[0]]]
        for word in words[1:]:
            previous = groups[-1][-1]['box']; current = word['box']
            h = max(previous[3]-previous[1], current[3]-current[1])
            vertical = min(previous[3], current[3])-max(previous[1], current[1])
            if vertical > .5 * min(previous[3]-previous[1], current[3]-current[1]) and current[0]-previous[2] > max(.025, 2.2*h*aspect):
                groups.append([])
            groups[-1].append(word)
        if len(groups) == 1:
            result.append(item)
            continue
        # Preserve source text offsets; never rebuild or silently change spelling.
        # Giữ nguyên ký tự, chỉ bỏ khoảng trắng ngăn giữa các cột.
        cursor = 0; fragments = []
        for group in groups:
            first = cursor
            for word in group:
                while cursor < len(item['text']) and item['text'][cursor].isspace():
                    cursor += 1
                if not item['text'].startswith(word['text'], cursor):
                    break
                cursor += len(word['text'])
            else:
                text = item['text'][first:cursor].strip()
                bounds = union_box(w['box'] for w in group)
                unresolved=[w for w in item.get('unresolved_words',[]) if valid_box(w.get('box')) and intersection(w['box'],bounds)/area(w['box'])>=.65]
                fragment=dict(item,text=text,raw_text=text,box=bounds,word_boxes=group,
                              split_from=item.get('candidate_id') or stable_id(item['box'],item['text']))
                if item.get('pending'):
                    fragment.update(pending=bool(unresolved),unresolved_words=unresolved,score=min(w.get('score',item.get('score',0.)) for w in group))
                fragments.append(fragment)
                continue
            break
        unresolved_count=sum(len(r.get('unresolved_words',[])) for r in fragments)
        if (len(fragments)==len(groups) and not item['text'][cursor:].strip()
                and (not item.get('pending') or (item.get('unresolved_words') and unresolved_count==len(item['unresolved_words'])))):
            result.extend(fragments)
        else:
            result.append(item)
    return result


def explicit_role(text, box):
    """Identify printed administrative markers / Nhận diện dấu hiệu hành chính in trên văn bản."""
    value = fold(text)
    x, y, r, z = box
    if re.match(r'^(?:nguoi trinh bay|bao cao vien|nguoi bao cao)\s*:',value): return 'presenter'
    if re.match(r'^(?:ngay ky|thoi gian ky|ky ngay)\s*:',value): return 'signed_at'
    if y<=.55 and re.match(r'^(?:\(|thoi gian\s*:).*ngay\s*\d+',value): return 'event_date'
    if y<=.42 and re.match(r'^v/v\s+',value): return 'subject'
    if re.match(r'^noi nhan\s*:', value): return 'recipients'
    if re.match(r'^kinh gui\s*:', value): return 'addressee'
    if re.match(r'^(ghi chu|chu thich)\s*:', value): return 'notes'
    if re.match(r'^(kt\.|tl\.|tuq\.|tm\.|q\.)\s*|^(truong ban|bo truong|chu tich|giam doc|thu truong|pho truong ban|pho bo truong|chanh van phong|tong bi thu)\s*$', value) and (x >= .40 or y >= .55):
        return 'signature'
    if y <= .40:
        if re.match(r'^(cong hoa xa hoi chu nghia viet nam|dang cong san viet nam)\b', value): return 'national_heading'
        if re.match(r'^doc lap\s*[-–—]\s*tu do\s*[-–—]\s*hanh phuc', value): return 'motto'
        if re.match(r'^(so\s*[:.]|so\s+\d|ky hieu\s*:)', value): return 'document_number'
        if re.match(r'^(?:[^,;:]{1,50},\s*)?ngay\s*\d{1,2}\s*thang\s*\d{1,2}\s*nam\s*\d{4}\s*$', value): return 'issued_place_date'
        if re.fullmatch(r'(?:du thao )?(quyet dinh|ke hoach|thong bao|bao cao(?: chuyen de)?|cong van|chi thi|nghi quyet|huong dan|to trinh|bien ban|chuong trinh|luat|nghi dinh|thong tu|quy che|quy dinh|de an)', value): return 'document_title'
        if x < .48 and re.match(r'^(bo |ban |uy ban |tong cuc |cuc |so |quan khu |bo tu lenh |dang uy |tinh uy |thanh uy )', value) and text.strip().isupper(): return 'issuer'
    return None


def lane(box):
    """Classify horizontal position / Phân loại vị trí ngang."""
    x, _, r, _ = box
    if r <= .56 and x < .40: return 'left'
    if x >= .40 and r > .56: return 'right'
    return 'wide'


def classify(regions):
    """Assign roles without modifying sources / Gán nhãn, không sửa nguyên văn."""
    roles = [explicit_role(r['text'], r['box']) if r.get('kind') != 'table' and not r.get('pending') and r.get('score',1)>=.55 else None for r in regions]
    from ..section_path import MARK
    anchors = {role for role in roles if role}
    # Require administrative anchors; avoid treating ordinary body text as header.
    # Cần dấu hiệu hành chính trước khi mở rộng các nhãn đầu trang.
    header = bool(anchors & {'national_heading','motto','document_number','issuer','document_title'})
    state = {}
    for i, r in enumerate(regions):
        if r.get('pending') or r.get('kind') == 'table' or r.get('score',1)<.55 or not r['text'].strip():
            state.clear(); continue
        text = r['text'].strip(); b = r['box']; side = lane(b)
        role = roles[i]
        if not role and (MARK.match(text) or re.match(r'^(can cu|bang \d|theo quy dinh|kinh thua|thua|kinh gui)\b',fold(text))):
            state.clear()
            header=False
            continue
        if not role and i and roles[i-1] in ('document_title','subject'):
            prior=regions[i-1]
            old=prior['box']
            centered=abs(b[0]+b[2]-1)<.22
            # Parenthetical subtitles often change from bold to italic.
            # Phụ đề trong ngoặc thường chuyển từ chữ đậm sang nghiêng.
            subtitle=text.startswith('(') and not text.endswith((';','!'))
            if (centered and -.005<=b[1]-old[3]<=.035
                    and (subtitle or not (prior.get('bold') and r.get('bold') is False))
                    and not text.endswith((';','.','!','?')) and not text.startswith(('-', '•'))):
                role='subject'
        previous = state.get(side)
        # Wide continuation lines may start in a narrow left block. / Dòng dài có thể nối khối trái.
        if side in ('left','wide'):
            related=[v for k,v in state.items() if k in ('left','wide') and v[0] in ('recipients','notes','addressee','subject')]
            if related and (not previous or max(v[1][3] for v in related)>previous[1][3]):
                previous=max(related,key=lambda v:v[1][3])
        if role is None and previous:
            old_role, old_box = previous
            gap = b[1]-old_box[3]
            height = max(b[3]-b[1], old_box[3]-old_box[1])
            close = -.3*height <= gap <= max(.025, 2*height)
            aligned = abs(b[0]-old_box[0]) < .09 or side == 'right'
            if close and aligned and old_role in ('recipients','notes','addressee'):
                role = old_role
            elif side == 'right' and old_role in ('signature','signature_name') and (close or 0 <= gap <= .20) and 2 <= len(text.split()) <= 9 and not re.search(r'[:;.!?]',text) and all(w[:1].isupper() for w in text.split()):
                role = 'signature_name'
            elif close and header and old_role in ('issuer','header_left') and b[1] <= .28 and (text.isupper() or text == '*'):
                role = 'issuer'
        if role is None and header and b[1] <= .25:
            if side=='left' and text.isupper(): role = 'header_left'
            elif side=='right' and text.isupper(): role = 'header_right'
        roles[i]=role
        if role: state[side]=(role,b)
        else: state.pop(side,None)
    return roles


def grouped(regions):
    """Collect each role/lane independently / Gom riêng từng vai trò và cột."""
    roles = classify(regions)
    blocks=[]; active={}
    for item,role in zip(regions,roles):
        side=lane(item['box'])
        if not role:
            active.clear(); blocks.append((None,[item])); continue
        key=(role,'block' if role in ('recipients','notes','addressee','subject') else side); previous=active.get(key)
        if previous is not None:
            old=blocks[previous][1][-1]['box']; new=item['box']
            if -.015 <= new[1]-old[3] <= max(.04,2*(old[3]-old[1])):
                blocks[previous][1].append(item); continue
        # Do not merge distant occurrences of the same role.
        # Không gộp các khối cùng loại nhưng cách xa nhau.
        active[key]=len(blocks); blocks.append((role,[item]))
    return blocks


def order_body(regions):
    """Read sustained two-column runs column by column; wide lines are barriers.
    Đọc các cột thực sự theo từng cột; dòng toàn chiều ngang là ranh giới.
    """
    output=[]; run=[]
    def flush():
        """Only reorder when both columns have repeated vertical overlap / Chỉ đảo khi hai cột thật sự song song."""
        left=[r for r in run if lane(r['box'])=='left']; right=[r for r in run if lane(r['box'])=='right']
        if len(left)>=2 and len(right)>=2 and max(left[0]['box'][1],right[0]['box'][1])<min(left[-1]['box'][3],right[-1]['box'][3]):
            output.extend(left+right)
        else: output.extend(run)
        run.clear()
    for item in regions:
        if lane(item['box'])=='wide':
            flush(); output.append(item)
        else: run.append(item)
    flush()
    return output
