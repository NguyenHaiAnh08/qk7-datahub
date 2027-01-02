/** Các bộ hướng dẫn của một tài khoản, theo cổng đang đứng và đúng quyền của người đó */
import type { Tour, TourAudience, TourViewer } from '../../types/tour';
import { baigiangTour } from './baigiang';
import { giamsatTour } from './giamsat';
import { headerTour } from './header';
import { quantriTour } from './quantri';
import { thuvienTour } from './thuvien';
import { vanbanTour } from './vanban';

export const buildTours = (audience: TourAudience, viewer: TourViewer): Tour[] => {
  if (audience === 'training') {
    return [
      headerTour(viewer, true),
      ...(viewer.has('COMMAND_VIEW') ? [giamsatTour(viewer)] : []),
      ...(viewer.isAdmin || viewer.isManager ? [quantriTour(viewer)] : []),
    ];
  }
  return [
    headerTour(viewer, false),
    vanbanTour(viewer),
    ...(viewer.has('LECTURE_VIEW') ? [baigiangTour(viewer)] : []),
    thuvienTour(viewer),
  ];
};
