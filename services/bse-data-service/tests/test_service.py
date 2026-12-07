"""The `bse` package is replaced with a mock: no test touches the network."""

import asyncio
import threading
import time
from pathlib import Path
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app import bse_client
from app.main import Settings, create_app

KEY = {"X-API-Key": "test-key"}


@pytest.fixture
def bse(monkeypatch):
    """The mocked BSE instance, preloaded with responses shaped like the real ones."""
    instance = MagicMock()
    factory = MagicMock(return_value=instance)
    factory.valid_groups = ("A", "B")
    monkeypatch.setattr(bse_client, "BSE", factory)

    instance.getScripCode.return_value = "500180"
    instance.quote.return_value = {"PrevClose": 862.55, "Open": 866.0, "High": 870.9, "Low": 859.5, "LTP": 868.0}
    instance.equityPriceVolumeT12M.return_value = {
        "Data": {"fields": ["dttm", "vale1", "vole"], "data": [["Mon Dec 08 2025 00:00:00", "1003.10", "201445"]]}
    }
    instance.fetchIndexNames.return_value = {"Table": [{"Indx_cd": "SENSEX", "shortalias": "BSE SENSEX"}]}
    instance.announcements.return_value = {"Table": [{"NEWSSUB": "Result"}], "Table1": [{"ROWCNT": 38}]}
    instance.gainers.return_value = [{"scripname": "UP"}]
    instance.losers.return_value = [{"scripname": "DOWN"}]

    def download(index, start, end, period, folder):
        path = Path(folder) / "index.csv"
        path.write_text("Date,Open,High,Low,Close\n1-December-2026,1,2,0.5,1.5\n", encoding="utf-8")
        return path

    instance.fetchHistoricalIndexData.side_effect = download
    instance.factory = factory
    return instance


@pytest.fixture
def settings(tmp_path):
    return Settings(api_key="test-key", data_dir=tmp_path / "data", rate_limit_per_minute=1000, trust_proxy=False)


@pytest.fixture
def client(bse, settings):
    with TestClient(create_app(settings)) as test_client:
        yield test_client


def get(client, path, **kwargs):
    return client.get(path, headers=KEY, **kwargs)


def test_health_needs_no_key(client):
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("path", ["/quote/HDFCBANK", "/history/HDFCBANK", "/indices", "/announcements/HDFCBANK", "/movers"])
def test_other_endpoints_need_the_key(client, path):
    assert client.get(path).status_code == 401
    assert client.get(path, headers={"X-API-Key": "wrong"}).status_code == 401


def test_missing_server_key_fails_closed(bse, settings):
    settings.api_key = ""
    with TestClient(create_app(settings)) as test_client:
        assert get(test_client, "/indices").status_code == 503


def test_one_shared_client_created_at_startup_and_closed_at_shutdown(bse, settings):
    with TestClient(create_app(settings)) as test_client:
        bse.factory.assert_called_once_with(settings.data_dir)
        assert settings.data_dir.is_dir()
        get(test_client, "/quote/HDFCBANK")
        get(test_client, "/indices")
        bse.exit.assert_not_called()
    bse.factory.assert_called_once()
    bse.exit.assert_called_once()


def test_quote_is_cached(client, bse):
    first = get(client, "/quote/hdfcbank")
    second = get(client, "/quote/HDFCBANK")
    body = first.json()
    assert body | {"fetched_at": None} == {
        "symbol": "HDFCBANK", "scripcode": "500180", "open": 866.0, "high": 870.9,
        "low": 859.5, "close": 868.0, "prev_close": 862.55, "fetched_at": None,
    }
    assert second.json() == body
    assert (first.headers["X-Cache"], second.headers["X-Cache"]) == ("miss", "hit")
    bse.quote.assert_called_once_with("500180")
    bse.getScripCode.assert_called_once_with("HDFCBANK")


def test_quote_expires_after_its_ttl(bse, settings):
    settings.ttl_quote = 0.05
    with TestClient(create_app(settings)) as test_client:
        get(test_client, "/quote/HDFCBANK")
        time.sleep(0.1)
        get(test_client, "/quote/HDFCBANK")
    assert bse.quote.call_count == 2
    assert bse.getScripCode.call_count == 1  # symbol codes live much longer


def test_ttls_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("TTL_QUOTE_SECONDS", "7")
    monkeypatch.setenv("RATE_LIMIT_PER_MINUTE", "5")
    assert (Settings().ttl_quote, Settings().rate_limit_per_minute) == (7, 5)


def test_unknown_symbol_is_404_and_remembered(client, bse):
    bse.getScripCode.side_effect = ValueError("Could not find scrip code for NOPE")
    for _ in range(2):
        response = get(client, "/quote/NOPE")
        assert response.status_code == 404
        assert response.json() == {"detail": "Unknown BSE symbol: NOPE"}
    bse.getScripCode.assert_called_once()


@pytest.mark.parametrize("failure", [TimeoutError("slow"), ConnectionError("503: down"), KeyError("Header")])
def test_bse_failures_are_502_without_internals(client, bse, failure):
    bse.quote.side_effect = failure
    response = get(client, "/quote/HDFCBANK")
    assert response.status_code == 502
    assert "Traceback" not in response.text and "Header" not in response.text


def test_failures_are_not_cached(client, bse):
    bse.quote.side_effect = [TimeoutError("slow"), bse.quote.return_value]
    assert get(client, "/quote/HDFCBANK").status_code == 502
    assert get(client, "/quote/HDFCBANK").status_code == 200


def test_changed_response_shape_is_502(client, bse):
    bse.announcements.return_value = {"Different": []}
    assert get(client, "/announcements/HDFCBANK").status_code == 502


def test_history(client):
    body = get(client, "/history/HDFCBANK").json()
    assert body["data"] == [{"date": "2025-12-08", "price": 1003.1, "volume": 201445}]


def test_indices(client):
    assert get(client, "/indices").json()["data"] == [{"code": "SENSEX", "name": "BSE SENSEX"}]


def test_index_history_reads_the_csv_and_cleans_up(client, settings):
    body = get(client, "/index/BSE SENSEX/history?from=2026-12-01&to=2026-12-07").json()
    assert body["index"] == "SENSEX"
    assert body["data"] == [{"date": "2026-12-01", "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5}]
    assert list(settings.data_dir.iterdir()) == []


def test_index_history_none_is_an_empty_list(client, bse):
    bse.fetchHistoricalIndexData.side_effect = None
    bse.fetchHistoricalIndexData.return_value = None
    assert get(client, "/index/SENSEX/history?from=2026-12-05&to=2026-12-06").json()["data"] == []


@pytest.mark.parametrize(
    "query",
    ["from=bad&to=2026-12-01", "from=2026-13-01&to=2026-12-01", "to=2026-12-01",
     "from=2026-12-02&to=2026-12-01", "from=2026-12-01&to=2026-12-02&period=W"],
)
def test_index_history_bad_input_is_422(client, query):
    assert get(client, f"/index/SENSEX/history?{query}").status_code == 422


def test_unknown_index_is_404(client, bse):
    assert get(client, "/index/NOPE/history?from=2026-12-01&to=2026-12-02").status_code == 404
    bse.fetchHistoricalIndexData.assert_not_called()


def test_announcements_passes_page_and_scripcode_by_name(client, bse):
    body = get(client, "/announcements/HDFCBANK?page=2").json()
    assert (body["total"], body["page"], body["data"]) == (38, 2, [{"NEWSSUB": "Result"}])
    kwargs = bse.announcements.call_args.kwargs
    assert (kwargs["page_no"], kwargs["scripcode"]) == (2, "500180")
    assert (kwargs["to_date"] - kwargs["from_date"]).days == 365


@pytest.mark.parametrize("path", ["/announcements/HDFCBANK?page=0", "/quote/BAD SYMBOL!", "/movers?type=up",
                                  "/movers?by=sector", "/movers?pct_change=7", "/movers?by=group&name=QQ"])
def test_bad_parameters_are_422(client, path):
    assert get(client, path).status_code == 422


def test_movers(client, bse):
    assert get(client, "/movers?type=losers&by=index").json()["data"] == [{"scripname": "DOWN"}]
    bse.losers.assert_called_once_with(by="index", name="BSE SENSEX", pct_change="all")
    get(client, "/movers?by=group&name=b&pct_change=5")
    bse.gainers.assert_called_once_with(by="group", name="B", pct_change="5")


def test_rate_limit(bse, settings):
    settings.rate_limit_per_minute = 3
    with TestClient(create_app(settings)) as test_client:
        codes = [get(test_client, "/indices").status_code for _ in range(4)]
        assert codes == [200, 200, 200, 429]
        assert int(get(test_client, "/indices").headers["Retry-After"]) > 0
        assert test_client.get("/health").status_code == 200


def test_concurrent_misses_share_one_bse_call(bse, settings):
    release = threading.Event()

    def slow_quote(code):
        release.wait(2)
        return {"PrevClose": 1, "Open": 1, "High": 1, "Low": 1, "LTP": 1}

    bse.quote.side_effect = slow_quote
    app = create_app(settings)

    async def scenario():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test", headers=KEY) as http:
            requests = [asyncio.create_task(http.get("/quote/HDFCBANK")) for _ in range(8)]
            await asyncio.sleep(0.3)
            release.set()
            return await asyncio.gather(*requests)

    assert {r.status_code for r in asyncio.run(scenario())} == {200}
    assert bse.quote.call_count == 1


def test_route_prefix(bse, settings):
    with TestClient(create_app(settings, prefix="/api/bse")) as test_client:
        assert test_client.get("/api/bse/health").json() == {"status": "ok"}
        assert get(test_client, "/api/bse/indices").status_code == 200
