from bs4 import BeautifulSoup
from contextlib import asynccontextmanager
from curl_cffi import requests as curl_requests
from datetime import datetime, timedelta, timezone
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from langchain_ollama import ChatOllama
from langchain_core.output_parsers import PydanticOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_groq import ChatGroq
from pwdlib import PasswordHash
from pydantic import BaseModel, Field
from sqlmodel import Session, select
from typing import List, Optional
import diskcache
import feedparser
import hashlib
import jwt
import os
import re

from database import PortfolioItem, User, create_db_and_tables, get_session

load_dotenv()

SECRET_KEY = os.getenv("JWT_SECRET_KEY")
if not SECRET_KEY:
    raise ValueError("FATAL ERROR: JWT_SECRET_KEY is not set in the .env file!")
ALGORITHM = "HS256"
pwd_context = PasswordHash.recommended()
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/login")

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Everything before 'yield' runs on STARTUP
    print("Starting up... Initializing database tables.")
    create_db_and_tables()
    
    yield # App is running and serving requests
    
    # Everything after 'yield' runs on SHUTDOWN
    print("Shutting down... Cleaning up.")

app = FastAPI(
    title="FinGrasp AI API",
    description="Backend for the Enterprise Financial Summarization Engine",
    lifespan=lifespan
)

cache = diskcache.Cache("./ai_cache")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Will update later.
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def create_access_token(data: dict):
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(days=7)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)

async def get_current_user(token: str = Depends(oauth2_scheme), session: Session = Depends(get_session)):
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise HTTPException(status_code=401, detail="Invalid token")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid token")
        
    user = session.exec(select(User).where(User.username == username)).first()
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    return user

class UserCreate(BaseModel):
    username: str
    password: str

@app.post("/api/auth/register")
def register(user: UserCreate, session: Session = Depends(get_session)):
    db_user = session.exec(select(User).where(User.username == user.username)).first()
    if db_user:
        raise HTTPException(status_code=400, detail="Username already registered")
    
    hashed_password = pwd_context.hash(user.password)
    new_user = User(username=user.username, password_hash=hashed_password)
    session.add(new_user)
    session.commit()
    return {"message": "User created successfully"}

@app.post("/api/auth/login")
def login(form_data: OAuth2PasswordRequestForm = Depends(), session: Session = Depends(get_session)):
    user = session.exec(select(User).where(User.username == form_data.username)).first()
    if not user or not pwd_context.verify(form_data.password, user.password_hash):
        raise HTTPException(status_code=400, detail="Incorrect username or password")
    
    access_token = create_access_token(data={"sub": user.username})
    return {"access_token": access_token, "token_type": "bearer"}

class PortfolioItemCreate(BaseModel):
    ticker: str
    company_name: Optional[str] = None
    sector: Optional[str] = None
    weightage: float = 0.0
    shares: float = 0.0
    price: float = 0.0
    asset_type: str = "Equity"

@app.post("/api/portfolio/bulk")
def add_portfolio_bulk(items: List[PortfolioItemCreate], current_user: User = Depends(get_current_user), session: Session = Depends(get_session)):
    for item in items:
        new_item = PortfolioItem(
            user_id=current_user.id, 
            ticker=item.ticker.upper(), 
            company_name=item.company_name,
            sector=item.sector,
            weightage=item.weightage,
            shares=item.shares, 
            price=item.price, 
            asset_type=item.asset_type
        )
        session.add(new_item)
    session.commit()
    return {"message": "Bulk upload successful"}

@app.get("/api/portfolio")
def get_portfolio(current_user: User = Depends(get_current_user), session: Session = Depends(get_session)):
    items = session.exec(select(PortfolioItem).where(PortfolioItem.user_id == current_user.id)).all()
    return items

@app.post("/api/portfolio")
def add_portfolio_item(item: PortfolioItemCreate, current_user: User = Depends(get_current_user), session: Session = Depends(get_session)):
    new_item = PortfolioItem(
        user_id=current_user.id, 
        ticker=item.ticker.upper(), 
        company_name=item.company_name,
        sector=item.sector,
        weightage=item.weightage,
        shares=item.shares,
        price=item.price,
        asset_type=item.asset_type
    )
    session.add(new_item)
    session.commit()
    return {"message": f"Added {item.ticker} to portfolio"}

@app.delete("/api/portfolio/{item_id}")
def delete_portfolio_item(
    item_id: int, 
    current_user: User = Depends(get_current_user), 
    session: Session = Depends(get_session)
):
    item = session.get(PortfolioItem, item_id)
    if not item or item.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Item not found")
    
    session.delete(item)
    session.commit()
    return {"message": "Item deleted"}

# Pydantic schema
class Article(BaseModel):
    title: str
    link: str
    published: Optional[str] = None
    description: Optional[str] = None

class SummarizeRequest(BaseModel):
    url: str
    content: str

class StockAction(BaseModel):
    company_name: str = Field(description="The exact company name from the portfolio")
    action: str = Field(description="Must be strictly one of: BUY, SELL, HOLD, or HEDGE")
    reasoning: str = Field(description="One concise sentence explaining why this action is recommended based on the news.")

class SummaryResponse(BaseModel):
    headline: str = Field(description="A 5-10 word punchy headline for the summary")
    summary: str = Field(description="A concise 2-3 sentence actionable summary.")
    portfolio_impact: str = Field(description="Analyze how this specific news impacts the user's exact portfolio holdings. Be brutally honest.")
    sentiment: str = Field(description="Must be exactly: Bullish, Bearish, or Neutral")
    action_table: List[StockAction] = Field(description="A list of specific actions for each stock in the user's portfolio.")

# RSS Ingestion Endpoint
@app.get("/api/news", response_model=List[Article])
async def get_news(
    feed_url: str = Query("https://www.livemint.com/rss/markets", description="RSS Feed URL"),
    limit: int = Query(10, le=50, description="Number of articles to fetch (max 50)")
):
    """
    Fetches and parses an RSS feed, returning a structured list of articles.
    """
    try:
        feed = feedparser.parse(feed_url)
        
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to fetch the RSS feed: {str(e)}")

    if not feed.entries:
        raise HTTPException(
            status_code=400, 
            detail="Fetched the URL successfully, but found no RSS articles. The website might be blocking scrapers."
        )
        
    articles =[]
    
    for entry in feed.entries[:limit]:
        articles.append(Article(
            title=entry.get("title", "No Title"),
            link=entry.get("link", ""),
            published=entry.get("published", "Unknown Date"),
            description=entry.get("summary", entry.get("description", "")) 
        ))
        
    return articles

def scrape_full_article(url: str, fallback_text: str) -> str:
    # Don't try to scrape if it's a custom upload or the consolidated batch
    if url in ["consolidated", "custom", "custom-upload"]:
        return fallback_text
        
    try:
        print(f"Scraping full text from: {url}")
        res = curl_requests.get(url, impersonate="chrome", timeout=8)
        soup = BeautifulSoup(res.content, "html.parser")
        
        # Remove ads, navigation, and scripts
        for element in soup(["script", "style", "nav", "footer", "header"]):
            element.extract()
            
        text = soup.get_text(separator=' ')
        # Clean up excessive whitespace
        import re
        text = re.sub(r'\s+', ' ', text).strip()
        
        # If the scraper found good text, return the first 4000 characters. 
        # Otherwise, fall back to the RSS summary.
        return text[:4000] if len(text) > 200 else fallback_text
    except Exception as e:
        print(f"Scraping failed, falling back to summary. Error: {e}")
        return fallback_text

@app.post("/api/analyze", response_model=SummaryResponse)
async def analyze_article(
    request: SummarizeRequest,
    current_user: User = Depends(get_current_user), 
    session: Session = Depends(get_session),
    x_llm_key: Optional[str] = Header(None) 
):
    portfolio_items = session.exec(select(PortfolioItem).where(PortfolioItem.user_id == current_user.id)).all()
    
    if portfolio_items:
        portfolio_context = "\n".join([
            f"- {item.company_name or item.ticker} (Sector: {item.sector or 'General'}, Weight: {item.weightage}%): {item.shares} shares @ ${item.price}" 
            for item in portfolio_items
        ])
    else:
        portfolio_context = "The user currently has no stocks in their portfolio."

    print(f"Injecting {len(portfolio_items)} portfolio items into the LLM context for User {current_user.username}")

    # Try to scrape the full article text!
    deep_content = scrape_full_article(request.url, request.content)

    raw_key_string = f"{current_user.id}_{portfolio_context}_{deep_content}"
    cache_key = hashlib.sha256(raw_key_string.encode('utf-8')).hexdigest()

    cached_result = cache.get(cache_key)
    if cached_result:
        print("Cache hit! Returning instant personalized analysis.")
        return cached_result

    print("Cache miss. Running Agentic LLM pipeline...")

    # Route to Cloud vs Local LLM
    if x_llm_key:
        llm = ChatGroq(temperature=0, groq_api_key=x_llm_key, model_name="llama-3.1-8b-instant")
    else:
        llm = ChatOllama(
            model="gemma4:e2b", 
            format="json",
            temperature=1.0, 
            top_p=0.95,
            top_k=64
        )

    parser = PydanticOutputParser(pydantic_object=SummaryResponse)
    
    prompt = ChatPromptTemplate.from_messages([
        ("system", """<|think|>You are an elite Capital Markets Analyst and Fiduciary Advisor. 
        You will receive a CONSOLIDATED BATCH of multiple news articles. 
        
        CLIENT PORTFOLIO ({stock_count} Assets):
        {portfolio}
        
        CRITICAL RULES:
        1. YOU WILL BE PENALIZED IF YOU INCLUDE A STOCK JUST TO SAY "HOLD". 
        2. You are STRICTLY FORBIDDEN from writing "No direct news was provided". If you are tempted to write this, you MUST delete that stock from the table instead.
        3. If the news is just macro-economic (e.g., oil prices, inflation) and does not name a specific company in the portfolio, your action_table MUST be exactly: []"""),
        
        ("human", """BATCH NEWS FEED:
        {text}
        
        ABSOLUTE MANDATORY RULES:
        1. Output ONLY a valid JSON object.
        2. Study the two examples below and format your response exactly like them.
        
        --- EXAMPLE 1 (When the news specifically names companies in the portfolio) ---
        {{
          "headline": "Tech Giants Beat Earnings",
          "summary": "Major technology firms reported record profits today.",
          "portfolio_impact": "Directly benefits your IT sector holdings.",
          "sentiment": "Bullish",
          "action_table":[
            {{
              "company_name": "Tata Consultancy Services Ltd.",
              "action": "BUY",
              "reasoning": "The company reported record quarterly profits."
            }}
          ]
        }}
        
        --- EXAMPLE 2 (When the news is general/macro and names no portfolio companies) ---
        {{
          "headline": "Oil Prices Surge on Geopolitical Tension",
          "summary": "Crude oil prices spiked today due to international conflict.",
          "portfolio_impact": "Macro risks apply to the broader market, but no specific operational updates for your holdings were reported.",
          "sentiment": "Neutral",
          "action_table":[]
        }}
        
        Generate the JSON for the BATCH NEWS FEED now:""")
    ])

    try:
        chain = prompt | llm
        
        raw_response = chain.invoke({
            "text": deep_content,
            "portfolio": portfolio_context,
            "stock_count": len(portfolio_items)
        })
        
        response_text = raw_response.content.strip()
        
        # Defensive Regex Parsing
        match = re.search(r'\{.*\}', response_text, re.DOTALL)
        if match:
            cleaned_text = match.group(0)
        else:
            cleaned_text = response_text
            
        result = parser.parse(cleaned_text)
        
        cache.set(cache_key, result.model_dump(), expire=86400)
        return result

    except Exception as e:
        # This will print the exact text the LLM tried to send so we can debug it if it fails again
        print(f"RAW LLM OUTPUT FAILED: {raw_response.content if 'raw_response' in locals() else 'N/A'}")
        raise HTTPException(status_code=500, detail=f"LLM Processing failed: {str(e)}")