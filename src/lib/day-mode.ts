import * as React from 'react';

/** 주간(A안 '119 레드' 밝은 화면) / 야간(어두운 화면). 3D·지도처럼 CSS 색을 못 쓰는 화면이 읽는다. */
export const DayModeContext = React.createContext<boolean>(true);
export const useDayMode = () => React.useContext(DayModeContext);
