import os

# Tests never touch the network. Subprocesses inherit this too.
os.environ["FWOOMP_OFFLINE"] = "1"
