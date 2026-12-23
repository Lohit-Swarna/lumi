# PyInstaller hook for the backend package ("app" from services/api).
# Alembic loads env.py and the revision scripts from files at run time, so the migrations folder
# must be shipped as plain source files, not only as compiled modules inside the archive.
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

hiddenimports = collect_submodules("app")
datas = collect_data_files("app", include_py_files=False)
datas += collect_data_files("app.migrations", include_py_files=True)
