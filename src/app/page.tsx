export default function Home() {
  return (
    <main style={{ maxWidth: 800, margin: '40px auto', padding: '0 20px' }}>
      <h1>🎯 Forecast Platform</h1>
      <p>简化版预测市场平台 API 服务</p>

      <h2>API 端点</h2>
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 16 }}>
        <thead>
          <tr style={{ background: '#f5f5f5', textAlign: 'left' }}>
            <th style={thStyle}>方法</th>
            <th style={thStyle}>路径</th>
            <th style={thStyle}>说明</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style={tdStyle}><code>POST</code></td>
            <td style={tdStyle}><code>/api/users/:id/deposit</code></td>
            <td style={tdStyle}>用户充值（幂等）</td>
          </tr>
          <tr>
            <td style={tdStyle}><code>POST</code></td>
            <td style={tdStyle}><code>/api/bets</code></td>
            <td style={tdStyle}>下注（幂等）</td>
          </tr>
          <tr>
            <td style={tdStyle}><code>POST</code></td>
            <td style={tdStyle}><code>/api/bets/:id/settle</code></td>
            <td style={tdStyle}>结算订单</td>
          </tr>
          <tr>
            <td style={tdStyle}><code>POST</code></td>
            <td style={tdStyle}><code>/api/bets/:id/cancel</code></td>
            <td style={tdStyle}>取消订单</td>
          </tr>
          <tr>
            <td style={tdStyle}><code>GET</code></td>
            <td style={tdStyle}><code>/api/admin/reconcile?userId=...</code></td>
            <td style={tdStyle}>管理员对账</td>
          </tr>
        </tbody>
      </table>

      <h2>预置用户</h2>
      <ul>
        <li><strong>alice</strong> (ID: 1) — 余额: ¥1,000.00</li>
        <li><strong>bob</strong> (ID: 2) — 余额: ¥500.00</li>
        <li><strong>charlie</strong> (ID: 3) — 余额: ¥2,000.00</li>
      </ul>
    </main>
  );
}

const thStyle: React.CSSProperties = {
  padding: '10px 12px',
  borderBottom: '2px solid #ddd',
};

const tdStyle: React.CSSProperties = {
  padding: '8px 12px',
  borderBottom: '1px solid #eee',
};
