import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import { SimView } from '../src/ui/SimView';

test('a killed sim renderer is reported as a crash, not reloaded in place', async () => {
  const onEvent = jest.fn();
  await renderRouter({
    index: () => (
    <SimView
      lab={{ id: 'sim-1' } as never}
      location={{ indexUrl: 'file:///sim/index.html', folderUrl: 'file:///sim/' } as never}
      init={{ locale: 'en', theme: 'light', reducedMotion: false, lowPower: false, params: {}, tasks: [] } as never}
      readyTimeoutMs={60_000}
      label="Simulation"
      onHost={() => undefined}
      onEvent={onEvent}
      testID="sim"
    />
    ),
  });
  const webview = await screen.findByTestId('sim-webview');
  fireEvent(webview, 'renderProcessGone');
  expect(onEvent).toHaveBeenCalledWith({ kind: 'crashed', reason: 'fatal_error' });
  fireEvent(webview, 'contentProcessDidTerminate');
  expect(onEvent.mock.calls.filter(([e]) => e.kind === 'crashed')).toHaveLength(2);
});
