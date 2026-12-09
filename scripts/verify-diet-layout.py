"""Check the built app's diet surface using an isolated browser and local server.

Run with a Python environment containing Playwright and its Firefox browser:
    python scripts/verify-diet-layout.py
Use --screenshots DIRECTORY to retain review images, or --prove-flex-regression
 to confirm the geometry assertion also detects the original flex-shrink bug.
"""
import argparse
import functools
import http.server
import json
from pathlib import Path
import threading

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def geometry(page):
    return page.evaluate("""() => {
      const bounds = selector => {
        const element = document.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return {top: rect.top, bottom: rect.bottom, left: rect.left,
                right: rect.right, width: rect.width, height: rect.height};
      };
      return {canvas: bounds('.review-canvas'), diet: bounds('.diet-review'),
              calendar: bounds('.diet-calendar-scroll'),
              viewport: {width: innerWidth, height: innerHeight},
              documentWidth: document.documentElement.scrollWidth};
    }""")


def assert_contained(result):
    canvas, diet = result['canvas'], result['diet']
    assert canvas['bottom'] + 1 >= diet['bottom'], result
    assert canvas['left'] <= diet['left'] and canvas['right'] + 1 >= diet['right'], result
    assert result['documentWidth'] <= result['viewport']['width'], result


def verify(args):
    root = Path(__file__).resolve().parent.parent
    assert (root / 'dist/index.html').exists(), 'Run npm run build first.'
    handler = functools.partial(QuietHandler, directory=str(root / 'dist'))
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    screenshots = Path(args.screenshots) if args.screenshots else None
    if screenshots:
        screenshots.mkdir(parents=True, exist_ok=True)
    results = []
    try:
        with sync_playwright() as playwright:
            browser = playwright.firefox.launch(headless=True)
            page = browser.new_page(viewport={'width': 1280, 'height': 800})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            url = f'http://127.0.0.1:{server.server_port}/#/stats?view=diet&date=2026-11-09'
            page.goto(url)
            page.wait_for_selector('.diet-review')
            page.evaluate("""async () => {
              const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open('cailens');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              const records = [];
              const add = (id, day, hour, minute, order, title) => {
                const timestamp = new Date(2026, 10, day, hour, minute).getTime();
                records.push({id, title, startTime: timestamp,
                  endTime: timestamp + 600000, color: 'sand', categoryId: 'sand',
                  createdAt: timestamp, updatedAt: timestamp, typedKey: 'meal',
                  typedData: {type: 'meal', mealOrder: order,
                              foodTags: ['protein'], source: 'home'}});
              };
              for (let day = 9; day <= 15; day++) {
                add('layout-lunch-' + day, day, 12, 0, 'lunch', '番茄牛腩、杂粮饭');
                add('layout-dinner-' + day, day, 18, 0, 'dinner', '面条、青菜');
              }
              add('layout-midnight', 9, 0, 5, 'night_snack', '凌晨的记录');
              add('layout-duplicate', 9, 12, 0, 'lunch', '同一时刻的记录');
              add('layout-late', 9, 23, 59, 'night_snack', '晚间长标题'.repeat(20));
              await new Promise((resolve, reject) => {
                const tx = db.transaction('events', 'readwrite');
                for (const record of records) tx.objectStore('events').put(record);
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
              });
              db.close();
            }""")
            page.reload()
            page.wait_for_selector('.diet-meal')
            page.get_by_role('button', name='切换侧栏').click()
            page.wait_for_timeout(350)  # Complete the existing sidebar transition.
            assert page.locator('.diet-meal').count() == 17
            for width, height in [(1024, 640), (1280, 800), (1440, 900)]:
                page.set_viewport_size({'width': width, 'height': height})
                page.wait_for_timeout(100)
                closed = geometry(page)
                assert_contained(closed)
                assert page.locator('.diet-detail').count() == 0
                if height <= 800:
                    assert closed['canvas']['bottom'] <= height + 2, closed
                page.locator('.diet-calendar-scroll').evaluate('(e) => { e.scrollTop = 0; }')
                if screenshots:
                    page.screenshot(path=str(screenshots / f'diet-{width}.png'))
                page.get_by_role('button', name='11月9日，5餐').click()
                assert_contained(geometry(page))
                assert page.locator('.diet-detail-item').count() == 5
                page.locator('.diet-calendar-scroll').evaluate('(e) => { e.scrollTop = e.scrollHeight; }')
                assert page.locator('.diet-week-header').evaluate("""e => {
                  const header = e.getBoundingClientRect();
                  const viewport = e.closest('.diet-calendar-scroll').getBoundingClientRect();
                  return header.top >= viewport.top - 1 && header.bottom < viewport.bottom;
                }""")
                late = page.locator('.diet-meal').filter(has_text='23:59')
                assert late.is_visible()
                bounds = late.bounding_box()
                calendar = page.locator('.diet-calendar-scroll').bounding_box()
                header = page.locator('.diet-week-header').bounding_box()
                assert bounds['y'] >= header['y'] + header['height'] - 1
                assert bounds['y'] + bounds['height'] <= calendar['y'] + calendar['height'] + 1
                page.get_by_role('button', name='关闭当天详情').click()
                assert page.get_by_role('button', name='展开当天详情').evaluate('e => e === document.activeElement')
                results.append({'size': [width, height], 'contained': True,
                                'defaultCanvasBottom': round(closed['canvas']['bottom'], 1),
                                'stickyDates': True, 'lateMealReachable': True})
            page.get_by_role('tab', name='食物次数', exact=True).click()
            assert_contained(geometry(page))
            page.get_by_role('tab', name='月', exact=True).click()
            assert_contained(geometry(page))
            page.evaluate("document.documentElement.classList.add('dark')")
            assert_contained(geometry(page))
            page.get_by_role('button', name='切换侧栏').click()
            page.wait_for_timeout(350)
            page.set_viewport_size({'width': 390, 'height': 844})
            assert_contained(geometry(page))
            assert geometry(page)['diet']['width'] >= 250
            if args.prove_flex_regression:
                page.set_viewport_size({'width': 1024, 'height': 640})
                page.get_by_role('tab', name='时间线', exact=True).click()
                page.get_by_role('button', name='展开当天详情').click()
                page.add_style_tag(content='.routine-container {flex-shrink: 1 !important}.diet-calendar-scroll {max-height: none !important}')
                detected = False
                try:
                    assert_contained(geometry(page))
                except AssertionError:
                    detected = True
                assert detected, 'The geometry check failed to detect replayed overflow.'
            assert not errors, errors
            browser.close()
            print(json.dumps({'checks': results, 'frequencyAndDark': True,
                              'mobileSidebarCollapsed': True,
                              'runtimeErrors': errors,
                              'originalOverflowDetected': args.prove_flex_regression}, ensure_ascii=False))
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--screenshots')
    parser.add_argument('--prove-flex-regression', action='store_true')
    verify(parser.parse_args())
