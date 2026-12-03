import { init as create, use } from 'echarts/core';
import { LineChart, BarChart, HeatmapChart, ScatterChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, DataZoomInsideComponent, LegendComponent, VisualMapComponent, MarkLineComponent, MarkPointComponent, MarkAreaComponent, TitleComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { CanvasRenderer } from 'echarts/renderers';

use([LineChart, BarChart, HeatmapChart, ScatterChart, GridComponent, TooltipComponent, DataZoomInsideComponent, LegendComponent, VisualMapComponent, MarkLineComponent, MarkPointComponent, MarkAreaComponent, TitleComponent, LabelLayout, CanvasRenderer]);
const axisStyle = { axisLine: { show: false, onZero: false }, axisTick: { show: false }, splitLine: { show: false } };

export function init(node) {
  const fontFamily = getComputedStyle(node).fontFamily;
  return create(node, {
    animation: false,
    textStyle: { fontFamily, color: '#505c6b', fontSize: 13 },
    tooltip: { confine: true, textStyle: { fontFamily, fontSize: 14 } },
    categoryAxis: axisStyle,
    valueAxis: axisStyle,
  });
}
