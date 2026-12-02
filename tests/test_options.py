import pytest
from fastapi.testclient import TestClient
from backend.american import implied as american_iv
from backend.pricing import price, implied, greeks, payoff_bounds
from backend.data import normalize, normalize_eod, ROOT
from backend.app import app,current
import backend.app as app_module


@pytest.mark.parametrize('f,k,t,v,cp,want',[
    (7600,7700,9/365,.28,'C',90.0267710093161),
    (7600,7500,37/365,.26,'P',202.13921330260044),
    (100,100,1,.2,'C',7.846975606033844)])
def test_scipy_reference(f,k,t,v,cp,want):
    assert price(f,k,t,v,cp)==pytest.approx(want,abs=1e-9)
    assert implied(want,f,k,t,cp)==pytest.approx(v,abs=1e-9)


@pytest.mark.parametrize('strike,time,side,premium', [
    (97, 5/365, 'C', 3.499944),
    (97, 5/365, 'P', 0.500444),
    (100, 17/365, 'C', 2.924123),
    (108, 0.2, 'P', 11.063965),
    (118, 0.9, 'C', 6.665550),
])
def test_american_futures_iv_agrees_with_1024_step_tree(strike, time, side, premium):
    assert american_iv(premium, 100, strike, time, side) == pytest.approx(.34, abs=.00025)


def test_commodity_iv_compares_dated_settlements_and_keeps_old_price_fields():
    prior, day, expiry = '2026-12-01', '2026-12-02', '2026-12-25'
    symbol = 'AG2701C100'
    row = dict(series='AG2701', first_trade_date=prior, last_trade_date=expiry, strike=100, cp='C', multiplier=15)
    raw = dict(trade_date=day, calendar=[prior, day, expiry], futures={prior:{'AG2701':97}, day:{'AG2701':98}},
               catalog=dict(metadata={symbol+'.SHF':row}, series={'AG2701':dict(last_trade_date=expiry)}),
               rows=[[prior, symbol, 2, 4, 10], [day, symbol, 2, 0, 13]])
    base = normalize_eod(raw)
    assert 'iv_basis' not in base
    raw['settlement'] = {prior:dict(futures={'AG2701':99}, iv={symbol:.22}), day:dict(futures={'AG2701':101}, iv={symbol:.25})}
    snapshot = normalize_eod(raw)
    assert snapshot['iv_basis'] == 'settlement'
    assert snapshot['months'][0]['future_settle'] == 101
    assert snapshot['previous_eod']['months'][0]['future_settle'] == 99
    assert snapshot['previous_eod']['rows'][0]['iv'] == .22
    assert snapshot['rows'][0] == {**base['rows'][0], 'iv': .25}
    raw['settlement'][day]['iv'] = {}
    assert 'iv' not in normalize_eod(raw)['rows'][0]
    assert american_iv(10, 100, 90, .2, 'C') is None
    assert american_iv(1, 100, 100, 0, 'P') is None


def test_delta_gamma_finite_difference():
    f,k,t,v=7600,7700,9/365,.28;h=.1
    g=greeks(f,k,t,v,'C',100)
    assert g['delta']==pytest.approx((price(f+h,k,t,v,'C')-price(f-h,k,t,v,'C'))/(2*h),rel=1e-6)
    assert g['gamma']==pytest.approx((price(f+h,k,t,v,'C')-2*price(f,k,t,v,'C')+price(f-h,k,t,v,'C'))/h**2,rel=1e-5)


def test_payoff_bounds_spread_and_naked():
    legs=[dict(cp='C',strike=7600,quantity=1,multiplier=100,sign=1),dict(cp='C',strike=8000,quantity=1,multiplier=100,sign=-1)]
    assert payoff_bounds(legs,12000)==(12000,28000)
    assert payoff_bounds([legs[1]],-2000)==(None,2000)


def test_archived_unquoted_months_remain_empty():
    folder=ROOT/'data/raw/legacy/im_analysis_20260909'
    if not (folder/'chain.json').exists():
        pytest.skip('可选真实归档验收：本机未配置私有 Wind 归档')
    s=normalize(folder)
    assert len(s['months'])==6
    assert s['coverage']=={'contracts':288,'quoted':130}
    assert all(r['iv'] is None and r['bid'] is None for r in s['rows'] if r['month']=='202703')
    r=next(r for r in s['rows'] if r['code']=='MO2609-C-7700.CFE')
    assert r['oi_change']==848


def test_real_snapshot_prices_reproduce_quotes():
    if not (app_module._active_folder()/'chain.json').exists():
        pytest.skip('可选真实盘口验收：本机未配置私有 Wind 快照')
    s=current()
    assert s['coverage']['quoted']>0
    for r in s['rows']:
        if r['iv'] is not None:
            assert price(r['forward'],r['strike'],r['t'],r['iv'],r['cp'])==pytest.approx((r['bid']+r['ask'])/2,abs=1e-6)


def test_scenario_snapshot_and_invalid_legs(monkeypatch):
    monkeypatch.setattr(app_module,'state',{'data':dict(snapshot_id='unit-snapshot',spot=7600,rows=[
        dict(code='MO2609-C-7700.CFE',month='202609',cp='C',strike=7700,
             t=9/365,bid=89,ask=91,iv=.28,forward=7600,multiplier=100)])})
    with TestClient(app) as c:
        s=c.get('/api/options/v1/snapshot').json()
        body=dict(snapshot_id=s['snapshot_id'],legs=[dict(code='MO2609-C-7700.CFE',side='buy',quantity=1)],target=7700,days=1,iv_shift_pp=0)
        r=c.post('/api/options/v1/scenarios',json=body)
        assert r.status_code==200
        result=r.json();assert result['max_loss']==result['cost'];assert result['max_gain'] is None
        assert result['fees_included'] is False
        body['days']=100
        assert c.post('/api/options/v1/scenarios',json=body).status_code==422
        body['snapshot_id']='old'
        assert c.post('/api/options/v1/scenarios',json=body).status_code==409


def test_origin():
    with TestClient(app) as c:
        assert c.post('/api/options/v1/refresh',headers={'origin':'https://unrelated.test'}).status_code==403


def test_gateway_unknown_and_independent_health():
    from backend.gateway import app as gateway
    with TestClient(gateway) as c:
        assert c.get('/health').status_code==200
        assert c.get('/api/no-such-route').status_code==404
        assert c.get('/api/unknown/v1/test').status_code==404


def test_gateway_forwards_research_plan_patch():
    import httpx
    from backend.gateway import app as gateway
    payload={'rationale':'验证统一入口保存研究计划'}
    def transport(request):
        assert request.method=='PATCH'
        assert request.url.path=='/api/watchlists/7'
        assert request.url.port==8795
        import json
        assert json.loads(request.content)==payload
        return httpx.Response(200,json={'id':7,'plan':payload})
    with TestClient(gateway) as c:
        gateway.state.client=httpx.AsyncClient(transport=httpx.MockTransport(transport))
        result=c.patch('/api/futures/v1/watchlists/7',json=payload)
        assert result.status_code==200
        assert result.json()['plan']==payload


def test_gateway_module_failure_does_not_break_other_module():
    import httpx
    from backend.gateway import app as gateway
    def transport(request):
        if request.url.port==8795:
            raise httpx.ConnectError('futures stopped',request=request)
        assert request.url.path=='/api/options/v1/status'
        return httpx.Response(200,json={'status':'ok'})
    with TestClient(gateway) as c:
        gateway.state.client=httpx.AsyncClient(transport=httpx.MockTransport(transport))
        assert c.get('/api/futures/v1/products').status_code==503
        assert c.get('/api/options/v1/status').json()=={'status':'ok'}


def test_gateway_upstreams_configurable(monkeypatch):
    import importlib.util
    from pathlib import Path
    monkeypatch.setenv('DASHBOARD_FUTURES_API', 'http://futures.internal:9001/')
    monkeypatch.setenv('DASHBOARD_OPTIONS_API', 'http://options.internal:9002/')
    monkeypatch.setenv('DASHBOARD_SEATS_API', 'http://seats.internal:9003/')
    spec = importlib.util.spec_from_file_location('gateway_config_test', Path(__file__).parents[1] / 'backend/gateway.py')
    gateway = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gateway)
    assert gateway.TARGETS == {'futures': 'http://futures.internal:9001', 'options': 'http://options.internal:9002', 'seats': 'http://seats.internal:9003'}


def test_public_readonly_blocks_retired_actions_and_hides_shared_records(monkeypatch):
    import httpx
    from backend.gateway import app as gateway
    monkeypatch.setenv('DASHBOARD_PUBLIC_READONLY','1')
    called=[]
    def transport(request):
        called.append((request.method,request.url.path))
        return httpx.Response(200,json={'ok':True},headers={'X-Snapshot-State':'empty'})
    with TestClient(gateway) as client:
        gateway.state.client=httpx.AsyncClient(transport=httpx.MockTransport(transport))
        assert client.get('/api/futures/v1/watchlists').json()=={'items':[],'read_only':True}
        for method,path in [('post','futures/v1/watchlists'),('patch','futures/v1/watchlists/1'),('delete','futures/v1/watchlists/1'),('post','options/v1/refresh')]:
            assert getattr(client,method)('/api/'+path).status_code==403
        assert called==[]
        for path in ['futures/v1/scenario','options/v1/scenarios','options/v1/exit-analysis']:
            assert client.post('/api/'+path).status_code==403
        assert called==[]
        assert client.get('/api/options/v1/snapshot').headers['x-snapshot-state']=='empty'

def test_version_detects_publication_without_normalizing_snapshot(tmp_path, monkeypatch):
    folder = tmp_path / 'snapshot'
    folder.mkdir()
    monkeypatch.setattr(app_module, '_active_folder', lambda: folder)
    monkeypatch.setattr(app_module, 'normalize', lambda *_: pytest.fail('version must not parse a snapshot'))
    client = TestClient(app)
    assert client.get('/api/options/v1/version').status_code == 503
    path = folder / 'chain.json'
    path.write_text('{}')
    first = client.get('/api/options/v1/version')
    assert first.status_code == 200
    assert first.headers['cache-control'] == 'no-store'
    assert client.get('/api/options/v1/version').json() == first.json()
    path.write_text('{"updated":true}')
    assert client.get('/api/options/v1/version').json() != first.json()
    path.unlink()
    assert client.get('/api/options/v1/version').status_code == 503
