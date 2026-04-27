from contextlib import asynccontextmanager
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
import jwt
import os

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
    shares: float

@app.get("/api/portfolio")
def get_portfolio(current_user: User = Depends(get_current_user), session: Session = Depends(get_session)):
    items = session.exec(select(PortfolioItem).where(PortfolioItem.user_id == current_user.id)).all()
    return items

@app.post("/api/portfolio")
def add_portfolio_item(item: PortfolioItemCreate, current_user: User = Depends(get_current_user), session: Session = Depends(get_session)):
    new_item = PortfolioItem(user_id=current_user.id, ticker=item.ticker.upper(), shares=item.shares)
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

class SummaryResponse(BaseModel):
    headline: str = Field(description="A 5-10 word punchy headline for the summary")
    summary: str = Field(description="A concise 2-3 sentence actionable summary.")
    portfolio_impact: str = Field(description="Analyze how this specific news impacts the user's exact portfolio holdings. Be brutally honest.")
    sentiment: str = Field(description="Must be exactly: Bullish, Bearish, or Neutral")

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

@app.post("/api/analyze", response_model=SummaryResponse)
async def analyze_article(
    request: SummarizeRequest,
    # Require the user to be logged in (Uses the standard Authorization header)
    current_user: User = Depends(get_current_user), 
    session: Session = Depends(get_session),
    # Custom header for the Groq API key
    x_llm_key: Optional[str] = Header(None) 
):
    portfolio_items = session.exec(select(PortfolioItem).where(PortfolioItem.user_id == current_user.id)).all()

    if portfolio_items:
        portfolio_context = ", ".join([f"{item.shares} shares of {item.ticker}" for item in portfolio_items])
    else:
        portfolio_context = "The user currently has no stocks in their portfolio."

    cache_key = f"{request.url}_{current_user.id}"
    cached_result = cache.get(cache_key)
    if cached_result:
        print("Cache hit! Returning instant summary.")
        return cached_result

    print("Cache miss. Running LLM pipeline...")

    # If the user provided a key, use Groq (Cloud). Otherwise, use Ollama (Local)
    if x_llm_key:
        llm = ChatGroq(temperature=0, groq_api_key=x_llm_key, model_name="llama-3.1-8b-instant")
        print("☁️ Routing to Cloud LLM (Groq)")
    else:
        llm = ChatOllama(model="gemma4:e2b", temperature=0)
        print("💻 Routing to Local LLM (Ollama)")

    parser = PydanticOutputParser(pydantic_object=SummaryResponse)
    
    prompt = ChatPromptTemplate.from_messages([
        ("system", """You are an elite Capital Markets Analyst and Fiduciary Advisor. 
        Analyze the provided news and evaluate its direct impact on your client's portfolio.
        
        CLIENT PORTFOLIO: {portfolio}
        
        {format_instructions}"""),
        ("human", "News Article:\n\n{text}")
    ])

    try:
        chain = prompt | llm | parser
        
        result = chain.invoke({
            "text": request.content,
            "portfolio": portfolio_context,
            "format_instructions": parser.get_format_instructions()
        })
        
        cache.set(cache_key, result.model_dump(), expire=86400)
        return result

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"LLM Processing failed: {str(e)}")