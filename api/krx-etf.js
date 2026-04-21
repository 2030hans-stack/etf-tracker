// 파일 위치: /api/krx-etf.js
// Vercel에 올리면 자동으로 https://your-app.vercel.app/api/krx-etf 엔드포인트가 생김

export default async function handler(req, res) {
  // CORS 헤더 — 어떤 도메인에서도 호출 가능하게
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    // KRX ISIN 사이트에 POST 요청 (브라우저가 하는 것과 동일)
    const params = new URLSearchParams({
      method: "srchList",
      kwd: "상장지수",        // 검색 키워드
      pageNo: "1",
      pageSize: "100",        // 한 번에 100건
      stdcdGrpCd: "",
      mktYype: "",
    });

    const response = await fetch("https://isin.krx.co.kr/srch/srch.do", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Referer": "https://isin.krx.co.kr/srch/srch.do?method=srchList",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json, text/javascript, */*",
      },
      body: params.toString(),
    });

    if (!response.ok) {
      throw new Error(`KRX 응답 오류: ${response.status}`);
    }

    // KRX는 HTML 또는 JSON으로 응답 — 둘 다 처리
    const contentType = response.headers.get("content-type") || "";
    let items = [];

    if (contentType.includes("json")) {
      const json = await response.json();
      items = parseJson(json);
    } else {
      const html = await response.text();
      items = parseHtml(html);
    }

    // 비상장(미상장) 항목만 필터링
    const pending = items.filter(i => !i.listed);

    // 오늘 날짜
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStr = today.toISOString().slice(0, 10);

    // 코드부여 → 상장 평균 25 달력일
    const AVG_DAYS = 25;

    const result = pending.map(item => {
      const codeDate = new Date(item.code_date);
      const estDate = new Date(codeDate);
      estDate.setDate(estDate.getDate() + AVG_DAYS);
      return {
        ...item,
        est_list_date: estDate.toISOString().slice(0, 10),
        days_waiting: Math.round((today - codeDate) / 86400000),
      };
    });

    // 오늘 신규
    const today_new = result.filter(i => i.code_date === todayStr);

    // 전체 대기 (오래된 순)
    const all_pending = [...result].sort((a, b) =>
      new Date(a.code_date) - new Date(b.code_date)
    );

    // 이번주·다음주 상장 예정 (오늘 ~ +14일)
    const windowEnd = new Date(today);
    windowEnd.setDate(windowEnd.getDate() + 14);
    const upcoming = result
      .filter(i => {
        const est = new Date(i.est_list_date);
        return est >= today && est <= windowEnd;
      })
      .sort((a, b) => new Date(a.est_list_date) - new Date(b.est_list_date))
      .map(i => ({
        ...i,
        week: isThisWeek(new Date(i.est_list_date), today) ? "이번주" : "다음주",
      }));

    res.status(200).json({
      today_new,
      pending: all_pending,
      upcoming,
      total_fetched: items.length,
      data_date: todayStr,
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ── 파싱 헬퍼 ──────────────────────────────────────────

function parseJson(json) {
  // KRX JSON 응답 구조에 따라 조정 필요
  const rows = json?.list ?? json?.data ?? json?.result ?? [];
  return rows.map(r => ({
    code:      r.stdCd   ?? r.isinCd ?? "",
    name:      r.kor_Isin_Abbr ?? r.korIsinAbbr ?? r.name ?? "",
    issuer:    r.isur_Nm ?? r.isurNm ?? "",
    code_date: normalizeDate(r.lst_Dt ?? r.lstDt ?? r.issueDt ?? ""),
    listed:    (r.mktCtg ?? r.mktYype ?? "") !== "비상장",
    list_date: normalizeDate(r.listDt ?? ""),
  }));
}

function parseHtml(html) {
  // HTML 테이블 파싱 — 정규식으로 tr/td 추출
  const rows = [];
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  const tdRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;

  let trMatch;
  while ((trMatch = trRegex.exec(html)) !== null) {
    const cells = [];
    let tdMatch;
    const tdR = new RegExp(tdRegex.source, "gi");
    while ((tdMatch = tdR.exec(trMatch[1])) !== null) {
      cells.push(tdMatch[1].replace(/<[^>]+>/g, "").trim());
    }
    // 컬럼 순서: 상품구분, 표준코드, 한글종목명, 발행기관, 발행일, 만기일, 상장여부, 상장일, 코드부여일
    if (cells.length >= 7 && cells[1]?.startsWith("KR")) {
      rows.push({
        code:      cells[1],
        name:      cells[2],
        issuer:    cells[3],
        code_date: normalizeDate(cells[8] ?? cells[4]),
        listed:    cells[6] !== "비상장",
        list_date: normalizeDate(cells[7] ?? ""),
      });
    }
  }
  return rows;
}

function normalizeDate(str) {
  if (!str) return "";
  // YYYYMMDD → YYYY-MM-DD
  const s = str.replace(/\./g, "-").replace(/\//g, "-").trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;
  return s;
}

function isThisWeek(date, today) {
  const mon = new Date(today);
  mon.setDate(today.getDate() - today.getDay() + 1);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return date >= mon && date <= sun;
}
