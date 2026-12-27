import java.security.MessageDigest;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

public class Fixture {
  public void useMd5() throws Exception {
    String algo = "MD5";
    MessageDigest digest = MessageDigest.getInstance(algo);
  }

  public void lowIterations(String password, byte[] salt, int keyLength) {
    var iterations = 30;
    SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA512");
    SecretKey key = factory.generateSecret(new PBEKeySpec(password.toCharArray(), salt, iterations, keyLength));
  }
}
