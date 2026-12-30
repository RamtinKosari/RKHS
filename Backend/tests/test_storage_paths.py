import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class StoragePathTests(unittest.TestCase):
    def test_listed_names_and_path_boundaries(self):
        backend = Path(__file__).resolve().parents[1]
        script = """
import os
import app
root = app.UPLOAD_FOLDER
name = 'Review (1) فارسی.pdf'
with open(os.path.join(root, name), 'wb') as f:
    f.write(b'example')
client = app.app.test_client()
response = client.get('/api/download', query_string={'path': name})
assert response.status_code == 200 and response.data == b'example'
assert app.secure_path('../outside') is None
assert app.secure_path('.folder_passwords.json') is None
assert app.secure_path('/etc/passwd') is None
os.symlink(os.path.dirname(root), os.path.join(root, 'outside-link'))
assert app.secure_path('outside-link/secret') is None
"""
        with tempfile.TemporaryDirectory() as directory:
            env = dict(os.environ, PYTHONPATH=str(backend))
            result = subprocess.run([sys.executable, "-c", script], cwd=directory,
                                    env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
