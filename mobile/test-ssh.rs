// Replace only the SSH transport. The gateway and old relay speak their real protocols.
use std::{io, net::TcpStream};

// On Linux io::copy can splice from the socket while holding the stdout pipe
// lock. The gateway must be able to poll stdout before sending its first frame.
fn forward(mut from: impl io::Read, mut to: impl io::Write) -> io::Result<()> {
    let mut buffer = [0; 8192];
    loop {
        let n = from.read(&mut buffer)?;
        if n == 0 {
            return Ok(());
        }
        to.write_all(&buffer[..n])?;
        to.flush()?;
    }
}

fn main() -> io::Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    assert!(args.ends_with(&["-W".into(), "127.0.0.1:18740".into(), "shop".into()]));
    assert!(args.iter().any(|a| a == "StrictHostKeyChecking=yes"));
    let socket = TcpStream::connect(std::env::var("SHOP_UPLINK").unwrap())?;
    socket.set_nodelay(true)?;
    let input = socket.try_clone()?;
    std::thread::spawn(move || {
        let _ = forward(io::stdin().lock(), &input);
        let _ = input.shutdown(std::net::Shutdown::Write);
    });
    forward(socket, io::stdout().lock())
}
