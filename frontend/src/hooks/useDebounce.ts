import { useState, useEffect } from 'react';

/**
 * Custom hook to debounce any fast-changing value (e.g. search input).
 * Giúp ngăn chặn việc gọi API liên tục theo từng ký tự gõ phím.
 *
 * @param value Giá trị cần debounce
 * @param delay Thời gian chờ tính bằng mili-giây (mặc định: 500ms)
 * @returns Giá trị đã được debounce
 */
export function useDebounce<T>(value: T, delay: number = 500): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    // Khi xóa trắng ô tìm kiếm hoặc bấm "Xóa bộ lọc", phản hồi tức thì 0ms để không bị khựng 400–500ms và không bắn 2 API rời rạc
    if (typeof value === 'string' && value.length === 0) {
      setDebouncedValue(value);
      return;
    }

    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(handler);
    };
  }, [value, delay]);

  if (typeof value === 'string' && value.length === 0) {
    return value;
  }

  return debouncedValue;
}

export default useDebounce;

