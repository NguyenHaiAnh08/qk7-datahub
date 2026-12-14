"""Validate temporal and relationship metadata supplied by a local reviewer. / Kiểm tra metadata thời gian và quan hệ do người rà soát cục bộ cung cấp."""
from datetime import date
import json


TEXT_FIELDS = (
    "document_number", "issuer", "data_period", "authority", "scope", "relation_type",
    "target_document_id", "verification_status",
)
DATE_FIELDS = ("issued_at", "effective_from", "effective_to", "confirmed_at")


def registry_values(values):
    """Accept explicit values, preserve unknowns and reject inconsistent intervals. / Nhận giá trị rõ ràng, giữ phần chưa biết và loại khoảng thời gian mâu thuẫn."""
    if not isinstance(values, dict) or not values.keys() <= {*TEXT_FIELDS, *DATE_FIELDS, "aliases"}:
        raise ValueError("INVALID_DOCUMENT_REGISTRY_FIELDS")
    for field in (*TEXT_FIELDS, *DATE_FIELDS):
        item = values.get(field)
        if item is not None and (not isinstance(item, str) or not item.strip()):
            raise ValueError("INVALID_DOCUMENT_REGISTRY_VALUE: " + field)
    aliases = values.get("aliases")
    if aliases is not None and (not isinstance(aliases, list)
                                or not all(isinstance(alias, str) and alias.strip() for alias in aliases)):
        raise ValueError("INVALID_DOCUMENT_ALIASES")
    dates = {field: date.fromisoformat(values[field]) for field in DATE_FIELDS if values.get(field)}
    start, end = dates.get("effective_from"), dates.get("effective_to")
    if end and start and end < start:
        raise ValueError("INVALID_DOCUMENT_EFFECTIVE_INTERVAL")
    if values.get("verification_status") not in {None, "unverified", "verified", "confirmed"}:
        raise ValueError("INVALID_DOCUMENT_VERIFICATION_STATUS")
    return {**values, **{field: value.isoformat() for field, value in dates.items()}}


def matches_date(metadata, as_of):
    """Select only verified intervals for explicit historical or current queries. / Chỉ chọn khoảng hiệu lực đã xác minh cho truy vấn lịch sử hoặc hiện hành rõ ràng."""
    data = json.loads(metadata or "{}")
    if data.get("verification_status") not in {"verified", "confirmed"}:
        return False
    try:
        start = date.fromisoformat(data["effective_from"])
        end = date.fromisoformat(data["effective_to"]) if data.get("effective_to") else None
    except (ValueError, KeyError, TypeError):
        return False
    return start <= as_of and (end is None or as_of <= end)


def apply_replacements(scope, as_of=None):
    """A verified repeal stays effective after the repealing document expires. / Việc bãi bỏ đã xác minh vẫn có hiệu lực sau khi văn bản bãi bỏ hết hạn."""
    records = {vid: json.loads(row["metadata"] or "{}") for vid, row in scope.items()}
    replaced = set()
    for vid, data in records.items():
        if data.get("relation_type") not in {"replaces", "repeals"} or not data.get("scope"):
            continue
        if data.get("verification_status") not in {"verified", "confirmed"}:
            continue
        if as_of is not None:
            try:
                if date.fromisoformat(data["effective_from"]) > as_of:
                    continue
            except (ValueError, TypeError, KeyError):
                continue
        for other, predecessor in records.items():
            if (vid != other and data.get("target_document_id") == scope[other]["doc"]
                    and data["scope"] == predecessor.get("scope")
                    and data.get("data_period") == predecessor.get("data_period")
                    and (data.get("effective_from") or "") > (predecessor.get("effective_from") or "")):
                replaced.add(other)
    return {vid: row for vid, row in scope.items() if vid not in replaced
            and (as_of is None or matches_date(row["metadata"], as_of))}
