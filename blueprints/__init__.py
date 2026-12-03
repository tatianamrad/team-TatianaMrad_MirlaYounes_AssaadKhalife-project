"""
blueprints/__init__.py -- Exports all 5 modular Flask Blueprints for 3a2belkon.
"""
from blueprints.auth import auth_bp
from blueprints.bookings import bookings_bp
from blueprints.chat import chat_bp
from blueprints.planning import planning_bp
from blueprints.public import public_bp

ALL_BLUEPRINTS = (public_bp, auth_bp, planning_bp, bookings_bp, chat_bp)
