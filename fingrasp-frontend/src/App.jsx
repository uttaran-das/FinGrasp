import { useState, useEffect } from 'react';
import { Briefcase, Newspaper, MessageSquare, Plus, Send, LogOut, ChevronRight, GitBranch, Trash2, FileText, Upload, RefreshCw, Layers, XCircle } from 'lucide-react';

// Utility to fix HTML entities like &amp;
const decodeHTML = (html) => {
  if (!html) return "";
  const txt = document.createElement("textarea");
  txt.innerHTML = html;
  return txt.value;
};

// Utility to format dates securely
const formatDate = (dateStr) => {
  if (!dateStr || dateStr === "Unknown Date") return "Just now";
  return new Date(dateStr).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};

function App() {
  // --- STATE ---
  const [token, setToken] = useState(localStorage.getItem('jwt_token') || null);
  const [llmKey, setLlmKey] = useState(localStorage.getItem('llm_key') || '');
  const [username, setUsername] = useState(localStorage.getItem('username') || ''); 
  
  const [authMode, setAuthMode] = useState('login');
  const [authFormUser, setAuthFormUser] = useState('');
  const[password, setPassword] = useState('');

  const [activeTab, setActiveTab] = useState('news');
  const[news, setNews] = useState([]);
  const [portfolio, setPortfolio] = useState([]);
  
  // Persistent Chat State
  const [chatHistory, setChatHistory] = useState([]); 
  const[activeChatId, setActiveChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputMessage, setInputMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const [customDocTitle, setCustomDocTitle] = useState('');
  const[customDocContent, setCustomDocContent] = useState('');

  // --- LOCAL STORAGE SYNC ---
  useEffect(() => {
    if (username) {
      const saved = localStorage.getItem(`chatHistory_${username}`);
      if (saved) setChatHistory(JSON.parse(saved));
    }
  }, [username]);

  // Auto-save history when it changes
  useEffect(() => {
    if (username && chatHistory.length > 0) {
      localStorage.setItem(`chatHistory_${username}`, JSON.stringify(chatHistory));
    } else if (username && chatHistory.length === 0) {
      localStorage.removeItem(`chatHistory_${username}`);
    }
  }, [chatHistory, username]);

  // Sync active messages when switching chats
  useEffect(() => {
    if (activeChatId) {
      const session = chatHistory.find(s => s.id === activeChatId);
      if (session) setMessages(session.messages ||[]);
    }
  }, [activeChatId]);

  // Update specific chat session in history when new messages are added
  const updateChatSession = (sessionId, updatedMessages) => {
    setChatHistory(prev => prev.map(s => s.id === sessionId ? { ...s, messages: updatedMessages } : s));
  };

  // --- API HANDLERS ---
  const apiCall = async (endpoint, options = {}) => {
    const headers = { 'Content-Type': 'application/json', ...options.headers };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (llmKey) headers['x-llm-key'] = llmKey;
    const res = await fetch(`http://localhost:8000${endpoint}`, { ...options, headers });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  };

  const fetchNews = async () => {
    setLoading(true);
    try { const data = await apiCall('/api/news'); setNews(data); } 
    catch (err) { console.error("News fetch error:", err); }
    setLoading(false);
  };

  const fetchPortfolio = async () => {
    try { const data = await apiCall('/api/portfolio'); setPortfolio(data); } 
    catch (err) { console.error("Portfolio fetch error:", err); }
  };

  useEffect(() => { if (token) { fetchNews(); fetchPortfolio(); } }, [token]);

  // --- AUTHENTICATION ---
  const handleAuth = async (e) => {
    e.preventDefault();
    try {
      if (authMode === 'register') {
        await apiCall('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: authFormUser, password }) });
        alert("Registered! Please log in.");
        setAuthMode('login');
      } else {
        const formData = new URLSearchParams();
        formData.append('username', authFormUser);
        formData.append('password', password);
        const res = await fetch('http://localhost:8000/api/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formData.toString()
        });
        if (!res.ok) throw new Error("Login failed");
        const data = await res.json();
        setToken(data.access_token);
        setUsername(authFormUser);
        localStorage.setItem('jwt_token', data.access_token);
        localStorage.setItem('username', authFormUser);
      }
    } catch (err) { alert(err.message); }
  };

  const logout = () => {
    setToken(null); setUsername(''); setMessages([]); setChatHistory([]);
    localStorage.removeItem('jwt_token'); localStorage.removeItem('username');
  };

  // --- PORTFOLIO MANAGEMENT ---
  const handleCsvUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    
    const rows = text.split('\n').filter(row => row.trim() !== '');
    if (rows.length < 2) return alert("CSV file appears to be empty.");

    // Detect if it is the advanced format by checking the headers
    const headerRow = rows[0].toLowerCase();
    const hasDetailedHeaders = headerRow.includes('weightage') && headerRow.includes('company name');

    // Parse rows securely
    const items = rows.slice(1).map(row => {
      // ADVANCED REGEX: Splits by comma, but IGNORES commas inside double quotes!
      const cols = row.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/)
                      .map(col => col.replace(/^"|"$/g, '').trim());

      if (cols.length < 2 || !cols[0]) return null;

      if (hasDetailedHeaders && cols.length >= 5) {
        return { 
          ticker: cols[0], 
          company_name: cols[1], 
          sector: cols[2],               
          weightage: parseFloat(cols[3]),
          shares: 0,                     
          price: parseFloat(cols[4]), 
          asset_type: "Equity" 
        };
      } else {
        // Fallback: Standard Format (Ticker, Shares, Price, Type)
        return { 
          ticker: cols[0], 
          shares: parseFloat(cols[1]), 
          price: parseFloat(cols[2] || 0), 
          asset_type: cols[3] || "Equity" 
        };
      }
    }).filter(Boolean); // Removes any null rows

    try {
      await apiCall('/api/portfolio/bulk', { method: 'POST', body: JSON.stringify(items) });
      fetchPortfolio();
      alert(`Successfully uploaded ${items.length} assets to your portfolio!`);
    } catch (err) { 
      alert("CSV Upload failed: " + err.message); 
    }
    
    e.target.value = null; 
  };

  const addPortfolioItem = async (e) => {
    e.preventDefault();
    try {
      await apiCall('/api/portfolio', { 
        method: 'POST', 
        body: JSON.stringify({ 
          ticker: e.target.ticker.value, 
          shares: parseFloat(e.target.shares.value),
          price: parseFloat(e.target.price.value || 0),
          asset_type: e.target.asset_type.value
        }) 
      });
      fetchPortfolio();
      e.target.reset();
    } catch (err) { alert("Failed to add item: " + err.message); }
  };

  const deletePortfolioItem = async (id) => {
    try { await apiCall(`/api/portfolio/${id}`, { method: 'DELETE' }); fetchPortfolio(); } 
    catch (err) { alert("Failed to delete item: " + err.message); }
  };

  // --- AI ANALYSIS & CHAT ---
  const analyzeAllNews = () => {
    if (news.length === 0) return alert("No news to analyze.");
    const consolidatedContent = news.map(n => `[${decodeHTML(n.title)}]: ${decodeHTML(n.description)}`).join('\n\n');
    startAnalysis({
      title: "Consolidated Market Report",
      link: "consolidated",
      description: consolidatedContent
    });
  };

  const startAnalysis = async (article) => {
    setActiveTab('chat');
    setMessages([]);
    setLoading(true);

    try {
      const data = await apiCall('/api/analyze', {
        method: 'POST',
        body: JSON.stringify({ url: article.link, content: article.description || article.title })
      });

      const sessionId = crypto.randomUUID();
      const initialMessage = { id: crypto.randomUUID(), role: 'ai', type: 'analysis', data: data, article: article };
      
      const newSession = { id: sessionId, title: data.headline, messages: [initialMessage] };
      
      setMessages([initialMessage]);
      setChatHistory([newSession, ...chatHistory]);
      setActiveChatId(sessionId);
    } catch (err) { alert("Analysis failed: " + err.message); }
    setLoading(false);
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!inputMessage.trim() || !activeChatId) return;

    const newHumanMsg = { id: crypto.randomUUID(), role: 'human', content: inputMessage };
    const updatedMessages = [...messages, newHumanMsg];
    
    setMessages(updatedMessages);
    updateChatSession(activeChatId, updatedMessages);
    setInputMessage('');
    setLoading(true);

    // Mock API response for follow-up (To be wired to backend later)
    setTimeout(() => {
      const aiResponse = { id: crypto.randomUUID(), role: 'ai', type: 'text', content: "Follow-up backend endpoint coming next!" };
      const finalMessages =[...updatedMessages, aiResponse];
      setMessages(finalMessages);
      updateChatSession(activeChatId, finalMessages);
      setLoading(false);
    }, 1000);
  };

  const branchChat = (messageIndex) => {
    const branchedMessages = messages.slice(0, messageIndex + 1);
    setMessages(branchedMessages);
    updateChatSession(activeChatId, branchedMessages);
  };

  const deleteChatSession = (e, id) => {
    e.stopPropagation();
    const updated = chatHistory.filter(c => c.id !== id);
    setChatHistory(updated);
    if (activeChatId === id) { setActiveChatId(null); setMessages([]); setActiveTab('news'); }
  };

  // --- RENDER LOGIN ---
  if (!token) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <form onSubmit={handleAuth} className="bg-white p-8 rounded-xl shadow-lg w-96 border border-slate-200">
          <h2 className="text-2xl font-bold mb-6 text-slate-800 text-center flex justify-center items-center"><Briefcase className="mr-2" /> FinGrasp AI</h2>
          <input className="w-full mb-4 p-3 border rounded-lg bg-slate-50" placeholder="Username" value={authFormUser} onChange={e => setAuthFormUser(e.target.value)} required />
          <input className="w-full mb-6 p-3 border rounded-lg bg-slate-50" type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} required />
          <button className="w-full bg-blue-600 text-white p-3 rounded-lg font-bold hover:bg-blue-700 transition">
            {authMode === 'login' ? 'Access Analyst Portal' : 'Register Account'}
          </button>
          <p className="mt-4 text-center text-sm text-slate-500 cursor-pointer hover:text-blue-600" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>
            {authMode === 'login' ? "Need an account? Register" : "Have an account? Login"}
          </p>
        </form>
      </div>
    );
  }

  // --- RENDER MAIN APP ---
  return (
    <div className="flex h-screen bg-white font-sans text-slate-800">
      
      {/* SIDEBAR */}
      <div className="w-64 bg-slate-900 text-slate-300 flex flex-col">
        <div className="p-4 border-b border-slate-800">
          <h1 className="text-xl font-bold text-white flex items-center"><Briefcase className="mr-2" /> FinGrasp</h1>
        </div>
        
        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          <div className="space-y-2">
            <button onClick={() => setActiveTab('news')} className={`w-full flex items-center p-2 rounded hover:bg-slate-800 transition ${activeTab === 'news' ? 'bg-slate-800 text-white font-medium' : ''}`}><Newspaper className="mr-2 w-5 h-5" /> Live Feed</button>
            <button onClick={() => setActiveTab('upload')} className={`w-full flex items-center p-2 rounded hover:bg-slate-800 transition ${activeTab === 'upload' ? 'bg-slate-800 text-white font-medium' : ''}`}><FileText className="mr-2 w-5 h-5" /> Custom Doc</button>
            <button onClick={() => setActiveTab('portfolio')} className={`w-full flex items-center p-2 rounded hover:bg-slate-800 transition ${activeTab === 'portfolio' ? 'bg-slate-800 text-white font-medium' : ''}`}><Briefcase className="mr-2 w-5 h-5" /> Portfolio</button>
          </div>

          {/* CHAT HISTORY */}
          <div>
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Chat History</h3>
              {chatHistory.length > 0 && <button onClick={() => setChatHistory([])} className="text-xs text-red-400 hover:text-red-300">Clear</button>}
            </div>
            <div className="space-y-1">
              {chatHistory.map(session => (
                <div key={session.id} onClick={() => { setActiveTab('chat'); setActiveChatId(session.id); }} 
                     className={`w-full text-left p-2 text-sm rounded transition flex justify-between items-center cursor-pointer group ${activeChatId === session.id ? 'bg-blue-600 text-white' : 'hover:bg-slate-800'}`}>
                  <div className="flex items-center truncate mr-2"><MessageSquare className="mr-2 w-4 h-4 shrink-0" /><span className="truncate">{session.title}</span></div>
                  <XCircle className="w-4 h-4 opacity-0 group-hover:opacity-100 hover:text-red-300 transition shrink-0" onClick={(e) => deleteChatSession(e, session.id)} />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-800 space-y-4">
          <input type="password" placeholder="Groq API Key (Optional)" value={llmKey} onChange={e => {setLlmKey(e.target.value); localStorage.setItem('llm_key', e.target.value)}} className="w-full p-2 bg-slate-800 text-xs rounded border border-slate-700 text-white focus:outline-none focus:border-blue-500" />
          <button onClick={logout} className="w-full flex items-center text-sm text-slate-400 hover:text-white"><LogOut className="mr-2 w-4 h-4" /> Logout</button>
        </div>
      </div>

      {/* MAIN CONTENT AREA */}
      <div className="flex-1 flex flex-col bg-slate-50 relative">
        
        {/* VIEW: NEWS FEED */}
        {activeTab === 'news' && (
          <div className="p-8 h-full overflow-y-auto max-w-4xl mx-auto w-full">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-2xl font-bold flex items-center">Live Market Feed <button onClick={fetchNews} className="ml-4 p-2 bg-slate-200 rounded-full hover:bg-slate-300 transition text-slate-600"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button></h2>
              <button onClick={analyzeAllNews} className="bg-slate-900 text-white px-4 py-2 rounded-lg font-bold hover:bg-slate-800 flex items-center transition"><Layers className="w-4 h-4 mr-2"/> Analyze All</button>
            </div>
            
            <div className="space-y-4">
              {news.map((item, i) => (
                <div key={i} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm hover:shadow-md transition cursor-pointer flex justify-between items-center group" onClick={() => startAnalysis(item)}>
                  <div className="flex-1 mr-4">
                    <h3 className="font-bold text-lg text-slate-900 leading-tight">{decodeHTML(item.title)}</h3>
                    <p className="text-xs font-semibold text-blue-600 mt-1">{formatDate(item.published)}</p>
                    <p className="text-sm text-slate-500 mt-2 line-clamp-2">{decodeHTML(item.description)}</p>
                  </div>
                  <ChevronRight className="text-slate-300 group-hover:text-blue-500 shrink-0" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* VIEW: UPLOAD */}
        {activeTab === 'upload' && (
          <div className="p-8 h-full overflow-y-auto max-w-4xl mx-auto w-full">
            <h2 className="text-2xl font-bold mb-2">Analyze Custom Document</h2>
            <p className="text-slate-500 mb-8">Paste an earnings report or upload a text-based document to analyze it against your portfolio.</p>
            
            <form onSubmit={(e) => { e.preventDefault(); startAnalysis({ title: customDocTitle || "Custom Doc", link: "custom", description: customDocContent }); }} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6">
              <div className="flex items-center justify-center w-full">
                <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-slate-300 border-dashed rounded-lg cursor-pointer bg-slate-50 hover:bg-slate-100 transition">
                  <div className="flex flex-col items-center justify-center pt-5 pb-6">
                    <Upload className="w-8 h-8 mb-3 text-slate-400" />
                    <p className="text-sm text-slate-500"><span className="font-semibold">Click to upload</span> (.txt, .csv, .json)</p>
                  </div>
                  <input type="file" className="hidden" accept=".txt,.csv,.json" onChange={(e) => {
                    const f = e.target.files[0]; if(f) { setCustomDocTitle(f.name); const r = new FileReader(); r.onload = ev => setCustomDocContent(ev.target.result); r.readAsText(f); }
                  }} />
                </label>
              </div>
              <div>
                <input type="text" placeholder="Document Title (Optional)" value={customDocTitle} onChange={e => setCustomDocTitle(e.target.value)} className="w-full p-3 border border-slate-200 rounded-lg mb-4 bg-slate-50" />
                <textarea rows="10" placeholder="...Or paste document contents here" value={customDocContent} onChange={e => setCustomDocContent(e.target.value)} className="w-full p-4 border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500" required></textarea>
              </div>
              <button type="submit" disabled={loading} className="w-full bg-blue-600 text-white py-3 rounded-lg font-bold hover:bg-blue-700 transition disabled:opacity-50 flex justify-center items-center">
                {loading ? 'Analyzing...' : 'Analyze against Portfolio'}
              </button>
            </form>
          </div>
        )}

        {/* VIEW: PORTFOLIO */}
        {activeTab === 'portfolio' && (
          <div className="p-8 h-full overflow-y-auto max-w-4xl mx-auto w-full">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-2xl font-bold">Manage Portfolio</h2>
              {/* CSV Upload Label Button */}
              <label className="bg-slate-100 text-slate-700 px-4 py-2 border border-slate-300 rounded-lg font-bold hover:bg-slate-200 flex items-center transition cursor-pointer">
                <Upload className="w-4 h-4 mr-2"/> Bulk CSV
                <input type="file" accept=".csv" className="hidden" onChange={handleCsvUpload} />
              </label>
            </div>
            
            <form onSubmit={addPortfolioItem} className="flex space-x-2 mb-8 bg-white p-4 rounded-xl shadow-sm border border-slate-200">
              <input name="ticker" placeholder="Ticker" className="w-1/4 p-3 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" required />
              <input name="shares" type="number" step="0.01" placeholder="Shares" className="w-1/4 p-3 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" required />
              <input name="price" type="number" step="0.01" placeholder="Price ($)" className="w-1/4 p-3 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <select name="asset_type" className="w-1/4 p-3 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="Equity">Equity</option><option value="Crypto">Crypto</option><option value="Bond">Bond</option><option value="Option">Option</option>
              </select>
              <button className="bg-blue-600 text-white px-4 py-2 rounded-lg font-bold hover:bg-blue-700 flex items-center transition"><Plus className="w-5 h-5" /></button>
            </form>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-xs font-bold tracking-wider">
                  <tr>
                    <th className="p-4">Asset & Company</th>
                    <th className="p-4">Sector</th>
                    <th className="p-4">Weight</th>
                    <th className="p-4">Shares</th>
                    <th className="p-4">Price</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolio.length === 0 ? (
                    <tr><td colSpan="6" className="p-8 text-center text-slate-500">No assets in portfolio.</td></tr>
                  ) : portfolio.map((item, i) => (
                    <tr key={i} className="border-b border-slate-100 last:border-0 hover:bg-slate-50 transition">
                      <td className="p-4">
                        <span className="font-bold text-slate-900">{item.ticker}</span>
                        {item.company_name && <span className="block text-xs text-slate-500">{item.company_name}</span>}
                      </td>
                      <td className="p-4 text-slate-600 text-sm">{item.sector || '-'}</td>
                      <td className="p-4 font-semibold text-blue-600">{item.weightage > 0 ? `${item.weightage}%` : '-'}</td>
                      <td className="p-4 text-slate-600">{item.shares > 0 ? item.shares : '-'}</td>
                      <td className="p-4 text-slate-600">${item.price.toFixed(2)}</td>
                      <td className="p-4 text-right">
                        <button onClick={() => deletePortfolioItem(item.id)} className="text-slate-400 hover:text-red-500 transition p-2 rounded hover:bg-red-50"><Trash2 className="w-4 h-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* VIEW: CHAT INTERFACE */}
        {activeTab === 'chat' && (
          <div className="flex flex-col h-full max-w-4xl mx-auto w-full">
            <div className="flex-1 overflow-y-auto p-8 space-y-6">
              {messages.length === 0 && loading && (
                 <div className="flex justify-center items-center h-full text-blue-600 animate-pulse font-medium">Generating Fiduciary Analysis...</div>
              )}

              {messages.map((msg, index) => (
                <div key={msg.id} className={`flex flex-col ${msg.role === 'human' ? 'items-end' : 'items-start'}`}>
                  
                  {msg.role === 'human' && index !== messages.length - 1 && (
                    <button onClick={() => branchChat(index)} className="text-xs flex items-center text-slate-400 hover:text-blue-500 mb-1 opacity-0 hover:opacity-100 transition-opacity">
                      <GitBranch className="w-3 h-3 mr-1" /> Branch from here
                    </button>
                  )}

                  <div className={`p-5 rounded-2xl max-w-3xl ${msg.role === 'human' ? 'bg-blue-600 text-white shadow-md' : 'bg-white border border-slate-200 shadow-sm w-full'}`}>
                    {msg.type === 'analysis' && (
                      <div className="space-y-4">
                        <div className="flex justify-between items-start border-b border-slate-100 pb-3">
                          <h4 className="text-xl font-bold text-slate-900">{msg.data.headline}</h4>
                          <span className={`text-xs font-bold px-2 py-1 rounded uppercase tracking-wider ml-4 ${msg.data.sentiment === 'Bullish' ? 'bg-green-100 text-green-700' : msg.data.sentiment === 'Bearish' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'}`}>
                            {msg.data.sentiment}
                          </span>
                        </div>
                        <p className="text-slate-700 text-lg leading-relaxed">{msg.data.summary}</p>
                        
                        <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
                          <h5 className="text-xs font-bold uppercase text-slate-500 mb-2 tracking-wider">Overall Portfolio Impact</h5>
                          <p className="text-slate-800 font-medium leading-relaxed">{msg.data.portfolio_impact}</p>
                        </div>

                        {/* NEW: Render Action Table */}
                        {msg.data.action_table && msg.data.action_table.length > 0 && (
                          <div className="mt-4 border border-slate-200 rounded-lg overflow-hidden">
                            <table className="w-full text-left text-sm">
                              <thead className="bg-slate-100 border-b border-slate-200">
                                <tr>
                                  {/* CHANGED: Ticker to Company */}
                                  <th className="p-3 font-bold text-slate-700">Company</th> 
                                  <th className="p-3 font-bold text-slate-700">Action</th>
                                  <th className="p-3 font-bold text-slate-700">Reasoning</th>
                                </tr>
                              </thead>
                              <tbody>
                                {msg.data.action_table.map((row, rIdx) => (
                                  <tr key={rIdx} className="border-b border-slate-100 last:border-0">
                                    {/* CHANGED: row.ticker to row.company_name */}
                                    <td className="p-3 font-bold text-slate-900">{row.company_name}</td>
                                    <td className="p-3">
                                      <span className={`px-2 py-1 text-xs font-bold rounded ${row.action === 'BUY' ? 'bg-green-100 text-green-800' : row.action === 'SELL' ? 'bg-red-100 text-red-800' : row.action === 'HOLD' ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-100 text-blue-800'}`}>
                                        {row.action}
                                      </span>
                                    </td>
                                    <td className="p-3 text-slate-600">{row.reasoning}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                    {msg.type === 'text' && <p className="text-slate-800 whitespace-pre-wrap">{msg.content}</p>}
                    {msg.role === 'human' && <p className="whitespace-pre-wrap">{msg.content}</p>}
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 bg-white border-t border-slate-200">
              <form onSubmit={handleSendMessage} className="relative flex items-center max-w-4xl mx-auto">
                <input 
                  type="text" 
                  value={inputMessage}
                  onChange={e => setInputMessage(e.target.value)}
                  placeholder="Ask a follow-up question..." 
                  className="w-full p-4 pr-12 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none transition shadow-inner"
                  disabled={loading || messages.length === 0}
                />
                <button type="submit" disabled={!inputMessage.trim() || loading} className="absolute right-3 p-2 text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition disabled:opacity-50 shadow-md">
                  <Send className="w-5 h-5" />
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;