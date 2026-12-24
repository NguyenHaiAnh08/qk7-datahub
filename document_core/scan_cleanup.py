"""Separate a black-and-white OCR copy from the original color page. / Tách bản OCR đen trắng khỏi trang màu gốc."""

from statistics import median

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat


def normalize_paper(image):
    """Estimate illumination on a reduced image so paper shadows go to white. / Ước lượng ánh sáng trên ảnh thu nhỏ để đưa bóng giấy về trắng."""
    gray = ImageOps.grayscale(image)
    small = gray.copy()
    small.thumbnail((460, 460), Image.Resampling.BOX)
    blur = small.filter(ImageFilter.MaxFilter(13)).filter(ImageFilter.GaussianBlur(3.5))
    paper = blur.resize(gray.size, Image.Resampling.BILINEAR)
    return ImageChops.subtract(gray, paper, offset=255)


def denoise(gray, least=0):
    """Smooth sensor grain in proportion to the noise measured on blank paper; clean pages return unchanged.
    Làm mịn hạt nhiễu theo mức nhiễu đo trên nền giấy trống; trang sạch được trả nguyên.

    Grain breaks thin strokes and tone marks, but smoothing a clean page would only blur them.
    Hạt nhiễu làm vỡ nét mảnh và dấu thanh, nhưng làm mịn trang sạch chỉ khiến chúng nhòe đi."""
    import cv2
    import numpy as np
    array = np.asarray(gray.convert("L"))
    paper = cv2.erode((array > 200).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    grain = float(array[paper].std()) if paper.any() else 0.
    strength = max(least, 2.1 * grain if grain >= 4 else 0)
    return Image.fromarray(cv2.fastNlMeansDenoising(array, None, strength, 5, 15)) if strength else gray


def threshold(image):
    histogram = image.histogram()[:248]
    count = sum(histogram)
    if not count:
        return 180
    mean = sum(level * hits for level, hits in enumerate(histogram))
    low_count = low_mean = highest = 0
    split = 180
    for level, hits in enumerate(histogram):
        low_count += hits
        low_mean += level * hits
        other = count - low_count
        if not low_count or not other:
            continue
        between = low_count * other * (low_mean / low_count - (mean - low_mean) / other) ** 2
        if between > highest:
            highest, split = between, level
    return min(216, max(157, split + 12))


def monochrome(image, gentle=False):
    cut = threshold(image) + (14 if gentle else 0)
    raster = image if gentle else image.filter(ImageFilter.UnsharpMask(radius=1.25, percent=105, threshold=5))
    return raster.point([0 if shade < min(232, cut) else 255 for shade in range(256)])


def tight_ink(mask, box):
    """Trim to black foreground while keeping space for accents and descenders. / Cắt sát mực đen nhưng chừa chỗ cho dấu và nét xuống dòng."""
    left, top, right, bottom = box
    clip = (max(0, left), max(0, top), min(mask.width, right), min(mask.height, bottom))
    if clip[0] >= clip[2] or clip[1] >= clip[3]:
        return None
    area = mask.crop(clip)
    found = ImageOps.invert(area).getbbox()
    if not found:
        return None
    x0, y0, x1, y1 = found
    return (clip[0] + max(0, x0 - 1), clip[1] + max(0, y0 - 1),
            clip[0] + min(area.width, x1 + 1), clip[1] + min(area.height, y1 + 1))


def ink_components(mask):
    width, height = mask.size
    remaining = {index for index, ink in enumerate(mask.tobytes()) if ink}
    while remaining:
        points = [remaining.pop()]
        for position in points:
            y, x = divmod(position, width)
            for row in range(max(0, y - 1), min(height, y + 2)):
                for column in range(max(0, x - 1), min(width, x + 2)):
                    neighbor = row * width + column
                    if neighbor in remaining:
                        remaining.remove(neighbor)
                        points.append(neighbor)
        yield points


def remove_isolated_specks(image, pixels_per_point):
    """Clean detached ink on light neutral paper surrounding an unresolved word. / Làm sạch mực rời trên nền giấy sáng trung tính quanh từ chưa rõ."""
    paper = tuple(round(channel) for channel in ImageStat.Stat(image).median)
    if min(paper) < 175 or max(paper) - min(paper) > 15:
        return image, 0
    cutoff = min(190, min(paper) - 38)
    dark = image.convert("L").point([255 if shade < cutoff else 0 for shade in range(256)])
    width, _ = dark.size
    strokes = Image.new("L", dark.size)
    small = []
    max_area = max(1, round((pixels_per_point * .6) ** 2))
    for component in ink_components(dark):
        if len(component) <= max_area:
            small.append(component)
        else:
            for position in component:
                strokes.putpixel((position % width, position // width), 255)
    if not small or strokes.getbbox() is None:
        return image, 0
    # Preserve detached accents and punctuation in the vicinity of a real stroke. / Giữ dấu và dấu câu rời gần nét chữ thật.
    radius = max(2, round(2.1 * pixels_per_point))
    protected = strokes.filter(ImageFilter.MaxFilter(radius * 2 + 1)).tobytes()
    clean, removed = image, 0
    for component in small:
        if any(protected[position] for position in component):
            continue
        pixels = [(position % width, position // width) for position in component]
        colors = [image.getpixel(point) for point in pixels]
        if any(max(color) - min(color) > 28 for color in colors):
            continue
        if not removed:
            clean = image.copy()
        for point in pixels:
            clean.putpixel(point, paper)
        removed += 1
    return clean, removed


def foreground_color(image, box):
    patch = image.crop(box)
    patch.thumbnail((72, 32), Image.Resampling.BOX)
    pixels = list(patch.convert("RGB").get_flattened_data())
    if not pixels:
        return "131313", None
    pixels.sort(key=lambda rgb: .299 * rgb[0] + .587 * rgb[1] + .114 * rgb[2])
    count = max(1, len(pixels) // 7)
    ink = tuple(round(median(rgb[channel] for rgb in pixels[:count])) for channel in range(3))
    if max(ink) - min(ink) <= 28:
        # The RGB value of dark neutral ink is unreliable under paper glare. / Giá trị RGB của mực tối trung tính không đáng tin khi giấy bị lóa.
        return "131313", None
    relative = sorted(range(3), key=lambda channel: -ink[channel])
    hue = (relative[0], relative[-1])
    return "".join(f"{value:02X}" for value in ink), hue


def crop_sheets(mask, boxes):
    """Lay out isolated word images in strips for a single second reading per batch. / Xếp ảnh từ riêng thành dải để đọc lại một lượt cho mỗi lô."""
    for offset in range(0, len(boxes), 32):
        crops = []
        for coords in boxes[offset:offset + 32]:
            crop = mask.crop(coords)
            target = max(32, min(65, round(crop.height * 1.65)))
            scaled = crop.resize((max(2, min(900, round(crop.width * target / crop.height))), target),
                                 Image.Resampling.NEAREST)
            crops.append(scaled)
        sheet = Image.new("L", (max(crop.width for crop in crops) + 42, len(crops) * 96 + 4), 255)
        for index, crop in enumerate(crops):
            sheet.paste(crop, (20, index * 96 + (96 - crop.height) // 2))
        yield offset, sheet
