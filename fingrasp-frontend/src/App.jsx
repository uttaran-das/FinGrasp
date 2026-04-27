import { useState, useEffect } from 'react';
import { Briefcase, Newspaper, MessageSquare, Plus, Send, LogOut, ChevronRight, GitBranch, FileText, Upload, Trash2 } from 'lucide-react';

function App() {
  // --- STATE MANAGEMENT ---
  const [token, setToken] = useState(localStorage.getItem('jwt_token') || null);
  const [llmKey, setLlmKey] = useState(localStorage.getItem('llm_key') || '');
  
  const [activeTab, setActiveTab] = useState('news'); // 'news', 'portfolio', 'chat'
  const [news, setNews] = useState([]);
  const [portfolio, setPortfolio] = useState([]);
  
  // Chat & History State
  const [chatHistory, setChatHistory] = useState([]); // Array of chat sessions
  const [activeChatId, setActiveChatId] = useState(null);
  const[messages, setMessages] = useState([]); // Messages for the active chat
  const [inputMessage, setInputMessage] = useState('');
  const [loading, setLoading] = useState(false);

  // Auth State
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState('login');

  const [customDocTitle, setCustomDocTitle] = useState('');
  const[customDocContent, setCustomDocContent] = useState('');

  // --- API CALLS ---
  const apiCall = async (endpoint, options = {}) => {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers,
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (llmKey) headers['x-llm-key'] = llmKey;

    const res = await fetch(`http://localhost:8000${endpoint}`, { ...options, headers });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  };

  // --- AUTHENTICATION ---
  const handleAuth = async (e) => {
    e.preventDefault();
    try {
      if (authMode === 'register') {
        await apiCall('/api/auth/register', { method: 'POST', body: JSON.stringify({ username, password }) });
        alert("Registered! Please log in.");
        setAuthMode('login');
      } else {
        const formData = new URLSearchParams();
        formData.append('username', username);
        formData.append('password', password);
        const res = await fetch('http://localhost:8000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formData.toString()
        });
        if (!res.ok) throw new Error("Login failed");
        const data = await res.json();
        setToken(data.access_token);
        localStorage.setItem('jwt_token', data.access_token);
      }
    } catch (err) {
      alert(err.message);
    }
  };

  const logout = () => {
    setToken(null);
    localStorage.removeItem('jwt_token');
    setMessages([]);
  };

  const fetchNews = async () => {
    try { const data = await apiCall('/api/news'); setNews(data); } catch (e) { console.error(e); }
  };

  const fetchPortfolio = async () => {
    try { const data = await apiCall('/api/portfolio'); setPortfolio(data); } catch (e) { console.error(e); }
  };

  // --- DATA FETCHING ---
  useEffect(() => {
    if (token) {
      fetchNews();
      fetchPortfolio();
    }
  }, [token]);

  const addPortfolioItem = async (e) => {
    e.preventDefault();
    const ticker = e.target.ticker.value;
    const shares = e.target.shares.value;
    try {
      await apiCall('/api/portfolio', { method: 'POST', body: JSON.stringify({ ticker, shares: parseFloat(shares) }) });
      fetchPortfolio();
      e.target.reset();
    } catch (err) { alert("Failed to add item: " + err.message); }
  };

  const deletePortfolioItem = async (id) => {
    try {
      await apiCall(`/api/portfolio/${id}`, { method: 'DELETE' });
      fetchPortfolio();
    } catch (err) { alert("Failed to delete item: " + err.message); }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    
    setCustomDocTitle(file.name);
    const reader = new FileReader();
    reader.onload = (event) => setCustomDocContent(event.target.result);
    reader.readAsText(file);
  };

  const submitCustomDocument = (e) => {
    e.preventDefault();
    if (!customDocContent.trim()) return;
    
    startAnalysis({
      title: customDocTitle || "Custom Uploaded Document",
      link: "custom-upload",
      description: customDocContent
    });
  };

  // --- AI AGENT INTERACTION ---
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

      const initialMessage = {
        id: crypto.randomUUID(),
        role: 'ai',
        type: 'analysis',
        data: data,
        article: article
      };
      
      setMessages([initialMessage]);
      
      // Add to history sidebar
      const newSession = { id: sessionId, title: data.headline };
      setChatHistory([newSession, ...chatHistory]);
      setActiveChatId(newSession.id);

    } catch (err) {
      alert("Analysis failed: " + err.message);
    }
    setLoading(false);
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!inputMessage.trim()) return;

    const newHumanMsg = { id: Date.now(), role: 'human', content: inputMessage };
    setMessages([...messages, newHumanMsg]);
    setInputMessage('');
    setLoading(true);

    // TODO: We will wire this up to a new /api/chat backend endpoint next!
    setTimeout(() => {
      setMessages(prev =>[...prev, { id: Date.now() + 1, role: 'ai', type: 'text', content: "This follow-up chat feature is ready to be wired to the backend!" }]);
      setLoading(false);
    }, 1000);
  };

  // THE BRANCHING FEATURE!
  const branchChat = (messageIndex) => {
    // Slice the array to throw away everything after the chosen message
    const branchedMessages = messages.slice(0, messageIndex + 1);
    setMessages(branchedMessages);
  };

  // --- UI COMPONENTS ---

  if (!token) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <form onSubmit={handleAuth} className="bg-white p-8 rounded-xl shadow-lg w-96">
          <h2 className="text-2xl font-bold mb-6 text-slate-800 text-center">FinGrasp AI</h2>
          <input className="w-full mb-4 p-2 border rounded" placeholder="Username" value={username} onChange={e => setUsername(e.target.value)} required />
          <input className="w-full mb-6 p-2 border rounded" type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} required />
          <button className="w-full bg-blue-600 text-white p-2 rounded font-bold hover:bg-blue-700">{authMode === 'login' ? 'Login' : 'Register'}</button>
          <p className="mt-4 text-center text-sm text-blue-600 cursor-pointer" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>
            {authMode === 'login' ? "Need an account? Register" : "Have an account? Login"}
          </p>
        </form>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-white font-sans text-slate-800">
      
      {/* LEFT SIDEBAR (Navigation & History) */}
      <div className="w-64 bg-slate-900 text-slate-300 flex flex-col">
        <div className="p-4 border-b border-slate-800">
          <h1 className="text-xl font-bold text-white flex items-center"><Briefcase className="mr-2" /> FinGrasp</h1>
        </div>
        
        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {/* Main Nav */}
          <div className="space-y-2">
            <button onClick={() => setActiveTab('news')} className={`w-full flex items-center p-2 rounded hover:bg-slate-800 transition ${activeTab === 'news' ? 'bg-slate-800 text-white' : ''}`}><Newspaper className="mr-2 w-5 h-5" /> News Feed</button>
            <button onClick={() => setActiveTab('upload')} className={`w-full flex items-center p-2 rounded hover:bg-slate-800 transition ${activeTab === 'upload' ? 'bg-slate-800 text-white font-medium' : ''}`}><FileText className="mr-2 w-5 h-5" /> Custom Doc</button>
            <button onClick={() => setActiveTab('portfolio')} className={`w-full flex items-center p-2 rounded hover:bg-slate-800 transition ${activeTab === 'portfolio' ? 'bg-slate-800 text-white' : ''}`}><Briefcase className="mr-2 w-5 h-5" /> My Portfolio</button>
          </div>

          {/* Chat History */}
          <div>
            <h3 className="text-xs font-bold uppercase text-slate-500 mb-3 tracking-wider">Chat History</h3>
            <div className="space-y-1">
              {chatHistory.map(session => (
                <button key={session.id} onClick={() => {setActiveTab('chat'); setActiveChatId(session.id);}} className={`w-full text-left truncate p-2 text-sm rounded transition flex items-center ${activeChatId === session.id ? 'bg-blue-600 text-white' : 'hover:bg-slate-800'}`}>
                  <MessageSquare className="mr-2 w-4 h-4 shrink-0" /> {session.title}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-800 space-y-4">
          <input type="password" placeholder="Groq Key (Optional)" value={llmKey} onChange={e => {setLlmKey(e.target.value); localStorage.setItem('llm_key', e.target.value)}} className="w-full p-2 bg-slate-800 text-xs rounded border border-slate-700 text-white focus:outline-none focus:border-blue-500" />
          <button onClick={logout} className="w-full flex items-center text-sm text-slate-400 hover:text-white"><LogOut className="mr-2 w-4 h-4" /> Logout</button>
        </div>
      </div>

      {/* MAIN CONTENT AREA */}
      <div className="flex-1 flex flex-col bg-slate-50 relative">
        
        {/* VIEW: NEWS FEED */}
        {activeTab === 'news' && (
          <div className="p-8 h-full overflow-y-auto max-w-4xl mx-auto w-full">
            <h2 className="text-2xl font-bold mb-6">Live Market Feed</h2>
            <div className="space-y-4">
              {news.map((item, i) => (
                <div key={i} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm hover:shadow-md transition cursor-pointer flex justify-between items-center group" onClick={() => startAnalysis(item)}>
                  <div>
                    <h3 className="font-bold text-lg">{item.title}</h3>
                    <p className="text-sm text-slate-500 mt-1 line-clamp-2">{item.description}</p>
                  </div>
                  <ChevronRight className="text-slate-300 group-hover:text-blue-500" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* VIEW: CUSTOM DOCUMENT UPLOAD */}
        {activeTab === 'upload' && (
          <div className="p-8 h-full overflow-y-auto max-w-4xl mx-auto w-full">
            <h2 className="text-2xl font-bold mb-2">Analyze Custom Document</h2>
            <p className="text-slate-500 mb-8">Paste an earnings report or upload a text-based document to analyze it against your portfolio.</p>
            
            <form onSubmit={submitCustomDocument} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6">
              
              <div className="flex items-center justify-center w-full">
                <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-slate-300 border-dashed rounded-lg cursor-pointer bg-slate-50 hover:bg-slate-100 transition">
                  <div className="flex flex-col items-center justify-center pt-5 pb-6">
                    <Upload className="w-8 h-8 mb-3 text-slate-400" />
                    <p className="text-sm text-slate-500"><span className="font-semibold">Click to upload</span> (.txt, .csv, .json)</p>
                  </div>
                  <input type="file" className="hidden" accept=".txt,.csv,.json" onChange={handleFileUpload} />
                </label>
              </div>

              <div>
                <input type="text" placeholder="Document Title (Optional)" value={customDocTitle} onChange={e => setCustomDocTitle(e.target.value)} className="w-full p-3 border border-slate-200 rounded-lg mb-4 bg-slate-50" />
                <textarea rows="10" placeholder="...Or paste document contents here" value={customDocContent} onChange={e => setCustomDocContent(e.target.value)} className="w-full p-4 border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500" required></textarea>
              </div>
              
              <button type="submit" disabled={loading} className="w-full bg-blue-600 text-white py-3 rounded-lg font-bold hover:bg-blue-700 transition disabled:opacity-50 flex justify-center items-center">
                {loading ? 'Analyzing Document...' : 'Analyze against Portfolio'}
              </button>
            </form>
          </div>
        )}

        {/* VIEW: PORTFOLIO */}
        {activeTab === 'portfolio' && (
          <div className="p-8 h-full overflow-y-auto max-w-4xl mx-auto w-full">
            <h2 className="text-2xl font-bold mb-6">Manage Portfolio</h2>
            <form onSubmit={addPortfolioItem} className="flex space-x-4 mb-8 bg-white p-4 rounded-xl shadow-sm border border-slate-200">
              <input name="ticker" placeholder="Ticker (e.g. AAPL)" className="flex-1 p-2 border rounded" required />
              <input name="shares" type="number" step="0.01" placeholder="Shares" className="w-32 p-2 border rounded" required />
              <button className="bg-blue-600 text-white px-4 py-2 rounded font-bold hover:bg-blue-700 flex items-center"><Plus className="w-5 h-5 mr-1" /> Add</button>
            </form>
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-xs font-bold">
                  <tr><th className="p-4">Asset</th><th className="p-4">Shares</th></tr>
                </thead>
                <tbody>
                  {portfolio.map((item, i) => (
                    <tr key={i} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                      <td className="p-4 font-bold">{item.ticker}</td><td className="p-4 text-slate-600">{item.shares}</td>
                      <td className="p-4 text-right">
                        <button onClick={() => deletePortfolioItem(item.id)} className="text-slate-400 hover:text-red-500 transition p-2 rounded hover:bg-red-50">
                          <Trash2 className="w-4 h-4" />
                        </button>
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
            
            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto p-8 space-y-6">
              {messages.length === 0 && loading && (
                 <div className="flex justify-center items-center h-full text-blue-600 animate-pulse font-medium">Analyzing against your portfolio...</div>
              )}

              {messages.map((msg, index) => (
                <div key={msg.id} className={`flex flex-col ${msg.role === 'human' ? 'items-end' : 'items-start'}`}>
                  
                  {/* Branching Button for previous human messages */}
                  {msg.role === 'human' && index !== messages.length - 1 && (
                    <button onClick={() => branchChat(index)} className="text-xs flex items-center text-slate-400 hover:text-blue-500 mb-1 opacity-0 hover:opacity-100 transition-opacity">
                      <GitBranch className="w-3 h-3 mr-1" /> Branch from here
                    </button>
                  )}

                  <div className={`p-5 rounded-2xl max-w-3xl ${msg.role === 'human' ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 shadow-sm'}`}>
                    
                    {/* Render the Structured AI Analysis */}
                    {msg.type === 'analysis' && (
                      <div className="space-y-4">
                        <div className="flex justify-between items-start border-b pb-3">
                          <h4 className="text-xl font-bold">{msg.data.headline}</h4>
                          <span className={`text-xs font-bold px-2 py-1 rounded uppercase tracking-wider ${msg.data.sentiment === 'Bullish' ? 'bg-green-100 text-green-700' : msg.data.sentiment === 'Bearish' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'}`}>
                            {msg.data.sentiment}
                          </span>
                        </div>
                        <p className="text-slate-700 text-lg">{msg.data.summary}</p>
                        <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
                          <h5 className="text-xs font-bold uppercase text-slate-500 mb-2">Portfolio Impact</h5>
                          <p className="text-slate-800 font-medium">{msg.data.portfolio_impact}</p>
                        </div>
                      </div>
                    )}

                    {/* Render standard text chats */}
                    {msg.type === 'text' && (
                       <p className="text-slate-800 whitespace-pre-wrap">{msg.content}</p>
                    )}
                    {msg.role === 'human' && (
                       <p className="whitespace-pre-wrap">{msg.content}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Input Box */}
            <div className="p-4 bg-white border-t border-slate-200">
              <form onSubmit={handleSendMessage} className="relative flex items-center max-w-4xl mx-auto">
                <input 
                  type="text" 
                  value={inputMessage}
                  onChange={e => setInputMessage(e.target.value)}
                  placeholder="Ask a follow-up question..." 
                  className="w-full p-4 pr-12 bg-slate-100 border-none rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  disabled={loading || messages.length === 0}
                />
                <button type="submit" disabled={!inputMessage.trim() || loading} className="absolute right-2 p-2 text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50">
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