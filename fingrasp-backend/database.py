from sqlmodel import SQLModel, Field, Session, create_engine
from typing import Optional
from datetime import datetime, timezone

# Database connection
sqlite_file_name = "fingrasp.db"
sqlite_url = f"sqlite:///{sqlite_file_name}"
engine = create_engine(sqlite_url, connect_args={"check_same_thread": False})

def create_db_and_tables():
    SQLModel.metadata.create_all(engine)

def get_session():
    with Session(engine) as session:
        yield session

class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(unique=True, index=True)
    password_hash: str

class PortfolioItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id")
    ticker: str = Field(index=True)
    company_name: Optional[str] = Field(default=None)
    sector: Optional[str] = Field(default=None)
    weightage: Optional[float] = Field(default=0.0)
    shares: Optional[float] = Field(default=0.0)
    price: Optional[float] = Field(default=0.0) 
    asset_type: Optional[str] = Field(default="Equity") 
    added_on: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))